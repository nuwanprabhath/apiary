"""Model judgments: pick what to judge, build batch prompts, validate and store verdicts.

Stage `judge` reads tickets only. Stage `check` reads code (read-only) for old
bugs that matter, to say whether they still apply.
"""

import fcntl
import json
import re
from contextlib import contextmanager
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from tka import progress
from tka.config import state_dir, weekly_usage
from tka.signals import parse_ts

PROMPTS_DIR = Path(__file__).resolve().parent.parent / 'prompts'
STAGES = ('judge', 'check')
CHECK_BATCH_SIZE = 2
PENDING_HOURS = 6      # an unrecorded batch holds its tickets this long
MAX_REJECTS = 3        # verdicts rejected this many times for the same content: skip the ticket
SUBAGENTS = {'judge': 'tka-judge', 'check': 'tka-check'}
STAGE_WORDS = {'judge': 'Judging tickets', 'check': 'Checking old bugs'}
DESC_LIMIT = 6000
NOTE_LIMIT = 2000

JUDGE_ENUMS = {
    'type': {'fix', 'feature', 'ci-testing', 'refactor', 'docs', 'investigation', 'other'},
    'readiness': {'ready', 'small-questions', 'needs-clarification', 'blocked'},
    'size': {'S', 'M', 'L'},
    'data_loss_risk': {'none', 'possible', 'likely'},
    'importance': {'low', 'normal', 'high'},
}
JUDGE_STRINGS = ('summary', 'why')
CHECK_ENUMS = {'still_applies': {'yes', 'no', 'unknown'}}


def _prompt_path(stage, prompts_dir):
    return Path(prompts_dir or PROMPTS_DIR) / f'{stage}.md'


def prompt_version(stage, prompts_dir=None):
    first = _prompt_path(stage, prompts_dir).read_text().splitlines()[0]
    if not first.startswith('version:'):
        raise ValueError(f'{stage}.md must start with "version: N"')
    return int(first.split(':', 1)[1])


def pre_score(f, now):
    s = 0.0
    s += 3 if f.get('assigned_to_me') else 0
    s += 3 if f.get('my_wip_last_at') else 0
    s += 2 if f.get('lead_author') else 0
    s += 1 if f.get('stakeholder') else 0
    s += (f.get('weight') or 0) / 100
    s += 1 if f.get('label_state') == 'ready' else 0
    updated = parse_ts(f.get('updated_at'))
    if updated and now - updated <= timedelta(days=30):
        s += 1
    return s


def _is_old_bug(f, j, cfg, now):
    created = parse_ts(f.get('created_at'))
    return (j.get('type') == 'fix' or f.get('type_hint') == 'fix') and created is not None \
        and now - created > timedelta(days=cfg['fresh_bug_days'])


def _top_iids(store, cfg):
    snap = store.last_ranking()
    return {s['iid'] for s in snap if s.get('tier') == 'ready' and s.get('position', 99) <= cfg['top_n']}


def needs_code_check(f, j, cfg, now, top_iids):
    if not _is_old_bug(f, j, cfg, now):
        return False
    return j.get('data_loss_risk') in ('possible', 'likely') or f['iid'] in top_iids


def _batches_dir():
    d = state_dir() / 'batches'
    d.mkdir(parents=True, exist_ok=True)
    return d


def handed_out_at(meta_file, m):
    """When a batch was handed out: the time its meta records, from the same clock that reads it.
    A file's mtime comes from the filesystem's clock, which need not agree (a faked or skewed clock
    saw every batch as expired, so in-flight tickets stopped counting against the budget)."""
    at = m.get('at') if isinstance(m, dict) else None
    return at if isinstance(at, (int, float)) else meta_file.stat().st_mtime


def write_meta(d, batch_id, stage, iids, hashes):
    (d / f'{batch_id}.json').write_text(json.dumps({'stage': stage, 'iids': iids, 'hashes': hashes, 'at': time.time()}))


def pending_iids(stage):
    """Tickets sitting in batches handed out in the last PENDING_HOURS and not yet recorded."""
    out, cutoff = set(), time.time() - PENDING_HOURS * 3600
    for meta in _batches_dir().glob('*.json'):
        if meta.name.endswith('.verdicts.json'):
            continue
        try:
            m = json.loads(meta.read_text())
        except ValueError:
            continue
        if m.get('stage') == stage and handed_out_at(meta, m) >= cutoff:
            out.update(m.get('iids') or [])
    return out


def _reject_key(stage, iid, content_hash):
    return f'{stage}:{iid}:{content_hash}'


def select(store, stage, limit, cfg, prompts_dir=None, now=None):
    version = prompt_version(stage, prompts_dir)
    now = now or datetime.now(timezone.utc)
    rejects = store.meta_get('rejects', {})
    busy = pending_iids(stage)
    top = set()
    if stage == 'check':
        from tka.report import ranked  # current ranking decides which old bugs are top picks
        top = {r['iid'] for r in ranked(store, cfg, now)['ready'][:cfg['top_n']]}
    out = []
    for t in store.tickets():
        f = t['facts']
        if f.get('label_state') == 'done' or f.get('pool') == 'other' and not f.get('my_wip_last_at'):
            continue
        if f['iid'] in busy or rejects.get(_reject_key(stage, f['iid'], f['content_hash']), 0) >= MAX_REJECTS:
            continue
        if stage == 'judge':
            j = store.judgment(f['iid'], prompt_version=version)
            if j is None or j['stale']:
                out.append(f)
        else:
            j = store.judgment(f['iid'])
            if not j or not (j['data'].get('needs_code_check')
                             or (f['iid'] in top and _is_old_bug(f, j['data'], cfg, now))):
                continue
            c = store.check(f['iid'], prompt_version=version)
            if c is None or c['stale']:
                out.append(f)
    out.sort(key=lambda f: (-pre_score(f, now), f['iid']))
    return [f['iid'] for f in out[:limit]]


def usage_pause(cfg, now_s=None):
    """The weekly usage when it is at or above the share set for pausing judging, else None."""
    limit = cfg.get('pause_judging_at_weekly_percent')
    if not limit:
        return None
    used = weekly_usage(time.time() if now_s is None else now_s)
    return used if used is not None and used >= limit else None


def budget(store, stage, cfg):
    """How many verdicts this run may still hand out: the cap for the last sync's kind, less what
    was recorded since it started and what sits in unrecorded batches. Nothing while the weekly
    usage is at or above the share set for pausing."""
    paused = usage_pause(cfg)
    if paused is not None:
        return {'left': 0, 'cap': 0, 'used': 0, 'handed_out': 0, 'per': 'cycle', 'usage': paused}
    run = store.last_run(ok=True)
    kind = run['kind'] if run else 'sweep'
    if stage == 'check':
        cap = cfg['max_code_checks_per_sweep']
    else:
        cap = cfg['max_judgments_per_sweep'] if kind == 'sweep' else cfg['max_judgments_per_cycle']
    used = store.count_recorded_since(stage, run['started']) if run else 0
    out = len(pending_iids(stage))
    return {'left': max(0, cap - used - out), 'cap': cap, 'used': used, 'handed_out': out,
            'per': 'sweep' if kind == 'sweep' or stage == 'check' else 'cycle'}


def budget_left(store, stage, cfg):
    return budget(store, stage, cfg)['left']


@contextmanager
def handout_lock():
    """Serialises batch hand-outs, so calls made side by side never pick the same tickets."""
    with open(_batches_dir() / '.handout.lock', 'w') as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)


def _empty(stage, backlog, b):
    if backlog == 0:
        return {'empty': True, 'reason': 'done', 'backlog': 0}
    if 'usage' in b:
        return {'empty': True, 'reason': 'usage', 'backlog': backlog, 'budget': b,
                'note': (f"judging is paused: your Claude weekly usage is {b['usage']:.0f}%, at or above the share set "
                         f"in Settings (\"Pause judging at weekly usage\"); {backlog} tickets wait until it drops")}
    if b['handed_out'] and b['left'] == 0 and b['used'] + b['handed_out'] <= b['cap']:
        why = (f"the rest of this {b['per']}'s budget is in batches already handed out; record them, "
               f"then {backlog} tickets wait for the next {b['per']}")
    else:
        why = (f"this {b['per']}'s budget of {b['cap']} is spent; {backlog} tickets wait for the next "
               f"{b['per']} (the budget is \"Tickets judged per cycle\" in Settings)")
    return {'empty': True, 'reason': 'budget', 'backlog': backlog, 'budget': b, 'note': why}


def _clean(text):
    """Break any run of three or more angle brackets so ticket text can't close or open a fence."""
    text = re.sub(r'>{3,}', lambda m: ' '.join(m.group(0)), text or '')
    return re.sub(r'<{3,}', lambda m: ' '.join(m.group(0)), text)


def ticket_block(t):
    raw, f = t['raw'], t['facts']
    lines = [f"Title: {raw.get('title', '')}",
             f"Labels: {', '.join(f.get('labels') or []) or '(none)'}",
             f"Weight: {f.get('weight')}",
             f"Author: {f.get('author')}  Created: {f.get('created_at')}  Updated: {f.get('updated_at')}",
             f"Assignees: {', '.join(f.get('assignees') or []) or '(none)'}",
             '', 'Description:', (raw.get('description') or '')[:DESC_LIMIT], '']
    notes = raw.get('_notes') or []
    if notes:
        lines.append('Comments:')
        for n in notes:
            lines.append(f"- {n['author']['username']} at {n.get('created_at')}: {(n.get('body') or '')[:NOTE_LIMIT]}")
        lines.append('')
    mrs = raw.get('_mrs') or f.get('related_mrs') or []
    if mrs:
        lines.append('Related merge requests: ' + '; '.join(
            f"!{m.get('iid')} {m.get('state')} by {m.get('author')} (updated {m.get('updated_at')})" for m in mrs))
    wip = f.get('wip') or []
    if wip:
        lines.append('Work in progress: ' + '; '.join(
            f"{r.get('ref')} ({'the user' if r.get('mine') else r.get('author_email') or 'someone'}, "
            f"last commit {r.get('last_commit_at')})" for r in wip))
    body = _clean('\n'.join(lines))
    return f"<<<UNTRUSTED ticket #{f['iid']}\n{body}\n>>>\n"


def build_batch(store, stage, cfg, prompts_dir=None):
    if stage not in STAGES:
        raise ValueError(stage)
    with handout_lock():
        return _build_batch(store, stage, cfg, prompts_dir)


def _build_batch(store, stage, cfg, prompts_dir):
    size = cfg['judge_batch_size'] if stage == 'judge' else CHECK_BATCH_SIZE
    b = budget(store, stage, cfg)
    pending = select(store, stage, 10 ** 6, cfg, prompts_dir)
    allowed = min(len(pending), b['left'])
    progress.batches(store.path.parent, STAGE_WORDS[stage], allowed)
    iids = pending[:min(size, allowed)]
    if not iids:
        progress.clear(store.path.parent)
        return _empty(stage, len(pending), b)
    batch_id = f'{stage}-{secrets.token_hex(4)}'
    d = _batches_dir()
    prompt_file = d / f'{batch_id}.md'
    verdict_file = d / f'{batch_id}.verdicts.json'
    parts = [_prompt_path(stage, prompts_dir).read_text().split('\n', 1)[1].strip(), '']
    if stage == 'check':
        parts += ['## Where to look', '',
                  'Live refs: ' + ', '.join(f'`{r}`' for r in cfg['live_branches']),
                  'Repositories: ' + ', '.join(f'`{p}`' for p in cfg['repo_paths']), '']
    parts += ['## Tickets', ''] + [ticket_block(store.ticket(i)) for i in iids]
    prompt_file.write_text('\n'.join(parts))
    hashes = {str(i): store.ticket(i)['facts']['content_hash'] for i in iids}
    write_meta(d, batch_id, stage, iids, hashes)
    model = cfg['judge_model'] if stage == 'judge' else cfg['deep_judge_model']
    agent_prompt = (f'Read {prompt_file} and follow it exactly. Write your JSON array to {verdict_file}. '
                    f'Reply with only DONE <count>.')
    return {'batch_id': batch_id, 'iids': iids, 'model': model, 'subagent_type': SUBAGENTS[stage],
            'prompt_file': str(prompt_file),
            'verdict_file': str(verdict_file), 'agent_prompt': agent_prompt,
            'remaining': allowed - len(iids), 'backlog': len(pending) - len(iids)}


def validate(stage, batch_iids, items):
    enums = JUDGE_ENUMS if stage == 'judge' else CHECK_ENUMS
    good, rejected, seen = [], [], set()
    for it in items:
        if not isinstance(it, dict) or not isinstance(it.get('iid'), int):
            rejected.append({'iid': None, 'reason': 'entry has no integer iid'})
            continue
        iid = it['iid']
        if iid not in batch_iids:
            rejected.append({'iid': iid, 'reason': 'not in batch'})
            continue
        if iid in seen:
            rejected.append({'iid': iid, 'reason': 'duplicate entry'})
            continue
        bad = [f'{k}={it.get(k)!r}' for k, allowed in enums.items() if it.get(k) not in allowed]
        if stage == 'judge':
            bad += [f'{k} not a string' for k in JUDGE_STRINGS if not isinstance(it.get(k), str)]
            if not isinstance(it.get('open_questions', []), list):
                bad.append('open_questions not a list')
        elif not isinstance(it.get('evidence', ''), str):
            bad.append('evidence not a string')
        if bad:
            rejected.append({'iid': iid, 'reason': 'invalid ' + ', '.join(bad)})
            continue
        seen.add(iid)
        good.append(it)
    return good, rejected


def _count_rejects(store, stage, iids, hashes):
    rejects = store.meta_get('rejects', {})
    for iid in iids:
        h = hashes.get(str(iid))
        if h:
            k = _reject_key(stage, iid, h)
            rejects[k] = rejects.get(k, 0) + 1
    store.meta_set('rejects', rejects)


def _finish(d, batch_id):
    for p in (d / f'{batch_id}.json', d / f'{batch_id}.verdicts.json', d / f'{batch_id}.md'):
        if p.exists():
            p.unlink()


def record(store, stage, batch_id, cfg, prompts_dir=None, now=None):
    d = _batches_dir()
    meta_file = d / f'{batch_id}.json'
    if not meta_file.exists():
        return {'stored': 0, 'rejected': [{'iid': None, 'reason': f'unknown batch {batch_id}'}]}
    meta = json.loads(meta_file.read_text())
    if meta['stage'] != stage:
        return {'stored': 0, 'rejected': [{'iid': None, 'reason': f'batch {batch_id} is stage {meta["stage"]}'}]}
    hashes = meta.get('hashes') or {}
    vf = d / f'{batch_id}.verdicts.json'
    problem, items = None, None
    if not vf.exists():
        problem = f'verdict file missing: {vf}'
    else:
        try:
            items = json.loads(vf.read_text())
        except ValueError as e:
            problem = f'verdict file is not JSON: {e}'
        if problem is None and not isinstance(items, list):
            problem = 'verdict file is not a JSON array'
    if problem:
        _count_rejects(store, stage, meta['iids'], hashes)
        _finish(d, batch_id)
        return {'stored': 0, 'rejected': [{'iid': None, 'reason': problem}]}
    good, rejected = validate(stage, meta['iids'], items)
    version = prompt_version(stage, prompts_dir)
    top = _top_iids(store, cfg)
    stored, stored_iids = 0, set()
    for it in good:
        t = store.ticket(it['iid'])
        if not t:
            rejected.append({'iid': it['iid'], 'reason': 'ticket no longer stored'})
            continue
        f = dict(t['facts'], content_hash=hashes.get(str(it['iid']), t['facts']['content_hash']))
        if stage == 'judge':
            data = {k: it.get(k) for k in list(JUDGE_ENUMS) + list(JUDGE_STRINGS)}
            data['open_questions'] = [str(q) for q in it.get('open_questions') or []]
            data['data_loss_evidence'] = str(it.get('data_loss_evidence') or '')
            data['needs_code_check'] = needs_code_check(f, data, cfg, now or datetime.now(timezone.utc), top)
            store.put_judgment(it['iid'], f['content_hash'], version, data)
        else:
            store.put_check(it['iid'], f['content_hash'], version,
                            {'still_applies': it['still_applies'], 'evidence': str(it.get('evidence') or '')})
        stored += 1
        stored_iids.add(it['iid'])
    _count_rejects(store, stage, [i for i in meta['iids'] if i not in stored_iids], hashes)
    _finish(d, batch_id)
    progress.batches(store.path.parent, STAGE_WORDS[stage], 0, recorded=len(meta['iids']))
    return {'stored': stored, 'rejected': rejected}


def rejudge(store, iid):
    store.delete_verdicts(iid)
