"""Updates for the user: new comments on tickets they take part in, sorted by a model, kept until they act.

A ticket is watched when it is assigned to the user, they filed it, they commented on it in the last
`watch_lookback_days`, or GitLab has a pending To-Do for it (a mention or a direct address). Every
new comment by someone else on a watched ticket becomes an update. A subagent sorts each into
`important` (wants their answer, a decision, or news they would act on), `fyi` or `noise`. An
important one stays highlighted until the user replies on that ticket, the ticket closes, or they
say they have seen it (`tka seen`). One the model has not sorted, or failed to sort, counts as
important: shown by mistake costs a glance, missed costs the comment.
"""

import json
import re
import secrets
from datetime import timedelta

from tka import judge, progress
from tka.signals import parse_ts

STAGE = 'updates'
SUBAGENT = 'tka-updates'
VERDICTS = ('important', 'fyi', 'noise')
SHOWN = ('important',)
CONTEXT_NOTES = 3
NOTE_LIMIT = 1500
EXCERPT = 140
WHY_WORDS = {'mentioned': 'mentions you', 'assigned': 'assigned to you', 'author': 'you filed it',
             'commented': 'you commented'}
WHY_ORDER = tuple(WHY_WORDS)
# How far back the first look reaches: older comments are history, not news.
FIRST_LOOK = timedelta(days=1)


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def mentions(body, me):
    return bool(me and re.search(rf'(?<![\w.-])@{re.escape(me)}(?![\w-])', body or '', re.I))


def why_text(why):
    return ', '.join(WHY_WORDS[w] for w in why.split(',') if w in WHY_WORDS)


# -- the watch set and collecting ------------------------------------------

def watch_set(gl, cfg, me, now):
    """{iid: set of reasons} and the issues already fetched while finding them."""
    watch, fetched = {}, {}

    def add(iid, why):
        watch.setdefault(iid, set()).add(why)

    for i in gl.issues(assignee_username=me):
        add(i['iid'], 'assigned')
        fetched[i['iid']] = i
    for i in gl.issues(author_username=me):
        add(i['iid'], 'author')
        fetched[i['iid']] = i
    for iid, action in gl.todos():
        add(iid, 'mentioned' if action in ('mentioned', 'directly_addressed') else 'assigned')
    since = (now - timedelta(days=cfg['watch_lookback_days'])).date().isoformat()
    for iid in gl.commented_issue_iids(since):
        add(iid, 'commented')
    return watch, fetched


def _why(reasons):
    return ','.join(w for w in WHY_ORDER if w in reasons)


def collect(store, gl, cfg, me, now, refresh):
    """Refresh the watched tickets, add their new comments as updates, clear what the user acted on.

    `refresh(issue)` stores one ticket's facts and comments (sync's `refresh_ticket`). The first run
    only sets the cursor, so the backlog is not reported as news.
    """
    watch, fetched = watch_set(gl, cfg, me, now)
    # Tickets with open updates are read too: one closed since the last look is in no open list.
    missing = sorted((set(watch) | {u['iid'] for u in store.updates()}) - set(fetched))
    for i in gl.issues_by_iid(missing) if missing else []:
        fetched[i['iid']] = i
    refreshed = 0
    stale = []
    for iid, i in fetched.items():
        t = store.ticket(iid)
        if i.get('state') == 'closed':
            if t and t['facts']['state'] == 'open':
                store.mark_gone(iid)
        elif t is None or t['raw'].get('updated_at') != i.get('updated_at') or t['facts']['state'] != 'open':
            stale.append(i)
    steps = progress.Steps(store.path.parent, 'Reading watched tickets', len(stale))
    for i in stale:
        refresh(i)
        refreshed += 1
        steps.step()
    steps.finish()

    cursor = store.meta_get('updates_cursor') or iso(now - FIRST_LOOK)
    added = 0
    for c in store.comments_for(sorted(watch), cursor):
        if c['author'] == me:
            continue
        if store.add_update(c, _why(watch[c['iid']]), mentions(c.get('body'), me)):
            added += 1
    store.meta_set('updates_cursor', iso(now))
    cleared = clear_acted(store, me)
    return {'watched': len(watch), 'refreshed': refreshed, 'new_updates': added, 'cleared': cleared}


def clear_acted(store, me):
    """Clear updates on closed tickets and ones the user replied after. Returns how many."""
    replied, closed = [], []
    for u in store.updates():
        t = store.ticket(u['iid'])
        if t is None:
            continue
        if t['facts']['state'] != 'open':
            closed.append(u['comment_id'])
            continue
        at = parse_ts(u['created_at'])
        if any(n['author']['username'] == me and at and parse_ts(n.get('created_at')) and parse_ts(n['created_at']) > at
               for n in t['raw'].get('_notes') or []):
            replied.append(u['comment_id'])
    store.clear_updates(replied, 'replied')
    store.clear_updates(closed, 'closed')
    return len(replied) + len(closed)


def seen(store, iids=None):
    """The user has seen these tickets' updates (all of them when `iids` is None). Returns how many cleared."""
    ids = [u['comment_id'] for u in store.updates() if iids is None or u['iid'] in iids]
    store.clear_updates(ids, 'seen')
    return len(ids)


# -- sorting by a model ----------------------------------------------------

def _given_up(store, comment_id):
    return store.meta_get('rejects', {}).get(judge._reject_key(STAGE, comment_id, 'c'), 0) >= judge.MAX_REJECTS


def _context(store, u):
    t = store.ticket(u['iid'])
    notes = [n for n in (t['raw'].get('_notes') or []) if n['id'] != u['comment_id']
             and (n.get('created_at') or '') <= (u['created_at'] or '')] if t else []
    return t, notes[-CONTEXT_NOTES:]


def update_block(store, u, me):
    t, earlier = _context(store, u)
    title = t['raw'].get('title', '') if t else ''
    lines = [f'Ticket #{u["iid"]}: {title}']
    if t:
        f = t['facts']
        lines.append(f"Ticket author: {f.get('author')}  Assignees: {', '.join(f.get('assignees') or []) or '(none)'}")
    if earlier:
        lines.append('Earlier comments:')
        lines += [f"- {n['author']['username']}: {(n.get('body') or '')[:NOTE_LIMIT]}" for n in earlier]
    lines += ['', f"New comment by {u['author']} at {u['created_at']}:", (u['body'] or '')[:NOTE_LIMIT * 2]]
    body = judge._clean('\n'.join(lines))
    head = (f"Comment {u['comment_id']}. Why the user watches this ticket: {why_text(u['why'])}."
            f"{' The comment mentions them (@' + me + ').' if u['mentions_me'] else ''}")
    return f"{head}\n<<<UNTRUSTED comment {u['comment_id']}\n{body}\n>>>\n"


def build_batch(store, cfg, me, prompts_dir=None):
    with judge.handout_lock():
        return _build_batch(store, cfg, me, prompts_dir)


def _build_batch(store, cfg, me, prompts_dir):
    busy = judge.pending_iids(STAGE)
    todo = [u for u in store.updates(untriaged=True)
            if u['comment_id'] not in busy and not _given_up(store, u['comment_id'])]
    progress.batches(store.path.parent, 'Sorting new comments', len(todo))
    todo = todo[:cfg['updates_batch_size']]
    if not todo:
        progress.clear(store.path.parent)
        return {'empty': True, 'reason': 'done', 'backlog': 0}
    ids = [u['comment_id'] for u in todo]
    batch_id = f'{STAGE}-{secrets.token_hex(4)}'
    d = judge._batches_dir()
    prompt_file, verdict_file = d / f'{batch_id}.md', d / f'{batch_id}.verdicts.json'
    head = judge._prompt_path(STAGE, prompts_dir).read_text().split('\n', 1)[1].strip()
    prompt_file.write_text('\n'.join([head.replace('{me}', me), '', '## Comments', ''] + [update_block(store, u, me) for u in todo]))
    (d / f'{batch_id}.json').write_text(json.dumps({'stage': STAGE, 'iids': ids, 'hashes': {str(i): 'c' for i in ids}}))
    return {'batch_id': batch_id, 'iids': ids, 'model': cfg['updates_model'], 'subagent_type': SUBAGENT,
            'prompt_file': str(prompt_file), 'verdict_file': str(verdict_file),
            'agent_prompt': (f'Read {prompt_file} and follow it exactly. Write your JSON array to {verdict_file}. '
                             'Reply with only DONE <count>.')}


def validate(batch_ids, items):
    good, rejected, seen_ids = [], [], set()
    for it in items:
        cid = it.get('comment_id') if isinstance(it, dict) else None
        if not isinstance(cid, int):
            rejected.append({'comment_id': None, 'reason': 'entry has no integer comment_id'})
        elif cid not in batch_ids:
            rejected.append({'comment_id': cid, 'reason': 'not in batch'})
        elif cid in seen_ids:
            rejected.append({'comment_id': cid, 'reason': 'duplicate entry'})
        elif it.get('verdict') not in VERDICTS:
            rejected.append({'comment_id': cid, 'reason': f"invalid verdict={it.get('verdict')!r}"})
        elif not isinstance(it.get('reason', ''), str) or not isinstance(it.get('asks_me', False), bool):
            rejected.append({'comment_id': cid, 'reason': 'reason must be a string and asks_me a boolean'})
        else:
            seen_ids.add(cid)
            good.append(it)
    return good, rejected


def record(store, batch_id):
    d = judge._batches_dir()
    meta_file = d / f'{batch_id}.json'
    if not meta_file.exists():
        return {'stored': 0, 'rejected': [{'comment_id': None, 'reason': f'unknown batch {batch_id}'}]}
    meta = json.loads(meta_file.read_text())
    if meta['stage'] != STAGE:
        return {'stored': 0, 'rejected': [{'comment_id': None, 'reason': f'batch {batch_id} is stage {meta["stage"]}'}]}
    vf = d / f'{batch_id}.verdicts.json'
    try:
        items = json.loads(vf.read_text()) if vf.exists() else None
    except ValueError:
        items = None
    if not isinstance(items, list):
        judge._count_rejects(store, STAGE, meta['iids'], meta['hashes'])
        judge._finish(d, batch_id)
        return {'stored': 0, 'rejected': [{'comment_id': None, 'reason': f'verdict file missing or not a JSON array: {vf}'}]}
    good, rejected = validate(meta['iids'], items)
    for it in good:
        store.set_update_verdict(it['comment_id'], it['verdict'], (it.get('reason') or '').strip()[:300],
                                 it.get('asks_me', False))
    done = {it['comment_id'] for it in good}
    progress.batches(store.path.parent, 'Sorting new comments', 0, recorded=len(meta['iids']))
    judge._count_rejects(store, STAGE, [i for i in meta['iids'] if i not in done], meta['hashes'])
    judge._finish(d, batch_id)
    return {'stored': len(good), 'rejected': rejected}


# -- what the user sees ----------------------------------------------------

def highlights(store):
    """Open updates worth the user's attention, newest first: important, or not sorted (yet or ever)."""
    return store.updates(verdicts=SHOWN)


def _excerpt(text, n=EXCERPT):
    text = ' '.join((text or '').split())
    return text if len(text) <= n else text[:n - 1] + '…'


def _link(store, iid):
    t = store.ticket(iid)
    url = t['facts'].get('web_url') if t else None
    title = t['facts'].get('title', '') if t else ''
    return (f'[#{iid}]({url})' if url else f'#{iid}') + (f' {title}' if title else '')


def update_line(store, u):
    why = why_text(u['why'])
    note = u['reason'] if u['verdict'] else 'not sorted yet'
    tail = '; '.join(x for x in (why, note) if x)
    return f"- {u['author']}: \"{_excerpt(u['body'])}\"" + (f" ({tail})" if tail else '')


def grouped_lines(store, rows):
    lines, by_iid = [], {}
    for u in rows:
        by_iid.setdefault(u['iid'], []).append(u)
    for iid, us in by_iid.items():
        lines.append(f'- {_link(store, iid)}')
        lines += ['  ' + update_line(store, u) for u in us]
    return lines


def render(store):
    rows = highlights(store)
    if not rows:
        return 'Nothing waiting for you.'
    lines = [f'## For you ({len(rows)})'] + grouped_lines(store, rows)
    lines += ['', 'Reply on the ticket, or say "seen #N", to clear one.']
    return '\n'.join(lines)


def pending(store):
    """The badge's count for Apiary: {count, summary, items}, items like "#12" or "#15 (2)"."""
    rows = highlights(store)
    counts = {}
    for u in rows:
        counts[u['iid']] = counts.get(u['iid'], 0) + 1
    items = [f'#{iid}' + (f' ({n})' if n > 1 else '') for iid, n in counts.items()]
    n = len(rows)
    return {'count': n, 'summary': f"{n} update{'' if n == 1 else 's'} for you" if n else '', 'items': items}
