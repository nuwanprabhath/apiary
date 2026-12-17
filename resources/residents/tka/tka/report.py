"""Markdown output: the update digest, lists, show and why. Plus the user's own actions."""

import re
from datetime import timedelta

from tka import rank as rk
from tka import updates as up
from tka.store import now_iso

SECTION_TITLES = {
    'dropped': 'Dropped work',
    'stale_others': 'Stale tickets assigned to others',
    'clarify': 'Needs clarification',
    'check_first': 'Old data-loss bugs to check first',
    'probably_fixed': 'Probably fixed, consider closing',
}


# -- data ----------------------------------------------------------------

def items(store):
    out = []
    for t in store.tickets():
        iid = t['facts']['iid']
        j, c = store.judgment(iid), store.check(iid)
        check = c['data'] if c and not c['stale'] else None  # a check of older content says nothing now
        out.append({'facts': t['facts'], 'judgment': j['data'] if j else None, 'check': check,
                    'actions': store.actions(iid)})
    return out


def ranked(store, cfg, now):
    releases = (store.meta_get('current_release'), store.meta_get('next_release'))
    return rk.rank(items(store), cfg, now, releases)


def _link(f):
    return f"[#{f['iid']}]({f.get('web_url')})" if f.get('web_url') else f"#{f['iid']}"


def _excerpt(text, n=120):
    text = ' '.join((text or '').split())
    return text if len(text) <= n else text[:n - 1] + '…'


CHIP_REASONS = ('assigned to you',)
EVIDENCE_MAX = 160


# How a pool reads on a chip; None leaves it out (the ticket's other chips say it).
POOL_CHIPS = {'assigned': 'assigned', 'unassigned': 'unassigned', 'stale_others': 'others, stale', 'other': None}


def _line(r, n=None):
    """A ticket as short lines: bold title with its link, chips then muted facts, a quoted code check."""
    f, j = r['facts'], r.get('judgment') or {}
    reasons = list(r['reasons'] or [])
    check = [x for x in reasons if x.startswith('code check:')]
    reason_chips = [x for x in reasons if x in CHIP_REASONS]
    pool = POOL_CHIPS.get(f.get('pool'), f.get('pool'))
    if 'assigned to you' in reason_chips:
        pool = None
    chips = [b for b in (pool, j.get('type') or f.get('type_hint'), j.get('size')) if b] + reason_chips
    facts = [x for x in reasons if x not in CHIP_REASONS and not x.startswith('code check:')]
    head = f"{n}. " if n else '- '
    out = [f"{head}{_link(f)} **{f.get('title', '')}**"]
    meta = ' '.join(f'`{c}`' for c in chips)
    if facts:
        meta = f"{meta} · {' · '.join(facts)}" if meta else ' · '.join(facts)
    if meta:
        out.append(f'   {meta}')
    if check:
        out.append(f"   > {_excerpt(check[0], EVIDENCE_MAX)} (`tka show {f['iid']}`)")
    text = _note_text(r)
    if text:
        out.append(f'   note: {text}')
    out.append('')
    return out


def _note_text(r):
    for a in r.get('actions') or []:
        if a['kind'] == 'note':
            return a['data'].get('text')
    return None


def waits_on(f):
    lhc = f.get('last_human_comment') or {}
    if f.get('unanswered_question') and lhc:
        m = re.match(r'@([\w.-]+)', lhc.get('excerpt') or '')
        if m:
            return m.group(1)
        if lhc.get('author') != f.get('author'):
            return f.get('author') or 'unknown'
        return 'whoever can answer the reporter'
    return 'unknown'


# -- update --------------------------------------------------------------

def _section(lines, sig, title, rows, cfg, tier=None):
    if not rows:
        return
    lines += ['', f'## {title}']
    for r in rows[:cfg['top_n']]:
        lines += _line(r)
        sig.append((title, r['iid']))
    if len(rows) > cfg['top_n']:
        lines.append(f"- … {len(rows) - cfg['top_n']} more: `tka list --tier {tier}`")


def _dismiss_asks(store):
    asks = []
    for a in store.actions():
        if a['kind'] != 'dismiss':
            continue
        t = store.ticket(a['iid'])
        if not t or t['facts']['state'] != 'open':
            continue
        h = t['facts']['content_hash']
        if h != a['data'].get('hash') and a['data'].get('asked_hash') != h:
            asks.append((t['facts'], a))
    return asks


def _baseline(store, cfg, r, snap, unseen, assigned_now):
    store.mark_seen([c['id'] for c in unseen])
    for f, a in _dismiss_asks(store):
        store.set_action(f['iid'], 'dismiss', dict(a['data'], hash=f['content_hash']))
    store.meta_set('known_assigned', assigned_now)
    store.meta_set('baseline_done', True)
    store.save_ranking(snap)
    body, sig = _body(store, cfg, r, [], {})
    store.meta_set('last_rendered', sig)
    lines = [f"Baseline: {len(store.tickets())} open tickets tracked. Earlier comments are marked as read.",
             '', '## Top picks']
    for n, x in enumerate(r['ready'][:cfg['top_n']], start=1):
        lines += _line(x, n)
    lines += ['', 'Counts: ' + ', '.join(f'{t}: {len(r[t])}' for t in rk.TIERS)]
    return '\n'.join(lines)


def _body(store, cfg, r, prev, moved):
    """The ranked sections, and a signature of what they show (ids per section).

    The signature leaves out derived lines (moved because, newly pickable) and tail counts, so it
    changes only when what the user would see changes.
    """
    lines, sig = [], []
    top = r['ready'][:cfg['top_n']]
    if top:
        lines += ['', '## Top picks']
        for n, x in enumerate(top, start=1):
            lines += _line(x, n)
            sig.append(('Top picks', x['iid'], n))
            if x['iid'] in moved:
                lines.append(f"   moved because {moved[x['iid']]}")
        for iid, why in moved.items():
            if iid not in [x['iid'] for x in top]:
                lines.append(f"- #{iid} {why}")
    _section(lines, sig, 'Data-loss bugs', r['data_loss'], cfg, 'data_loss')
    # Tickets only: a branch tied to no ticket is not listed (the user found it noise); `tka link-wip` still ties one.
    _section(lines, sig, SECTION_TITLES['dropped'], r['dropped'], cfg, 'dropped')
    was = {s['iid']: s['tier'] for s in prev}
    newly = [x for x in r['ready'] if was.get(x['iid']) == 'clarify']
    _section(lines, [], 'Newly pickable', newly, cfg, 'ready')
    _section(lines, sig, SECTION_TITLES['stale_others'], r['stale_others'], cfg, 'stale_others')
    if r['clarify']:
        lines += ['', '## Needs clarification']
        for x in r['clarify'][:cfg['top_n']]:
            f = x['facts']
            lines.append(f"- {_link(f)} **{f.get('title', '')}**")
            lines.append(f"   {_clarify_why(x)} · waits on: {waits_on(f)}")
            if _note_text(x):
                lines.append(f'   note: {_note_text(x)}')
            lines.append('')
            sig.append(('clarify', x['iid']))
        if len(r['clarify']) > cfg['top_n']:
            lines.append(f"- … {len(r['clarify']) - cfg['top_n']} more: `tka list --tier clarify`")
    _section(lines, sig, SECTION_TITLES['check_first'], r['check_first'], cfg, 'check_first')
    _section(lines, sig, SECTION_TITLES['probably_fixed'], r['probably_fixed'], cfg, 'probably_fixed')
    return lines, [list(x) for x in sig]


def render_update(store, cfg, now, baseline=False):
    r = ranked(store, cfg, now)
    snap = rk.snapshot(r)
    prev = store.last_ranking()
    assigned_now = sorted(t['facts']['iid'] for t in store.tickets(pools=['assigned']))
    unseen = store.unseen_comments()

    if baseline:
        return _baseline(store, cfg, r, snap, unseen, assigned_now)
    if not store.meta_get('baseline_done'):
        # Wait until both kinds of sync have run once, or the baseline misses the assigned tickets
        # and their whole history lands in Needs you on the next update.
        if store.meta_get('last_sweep') and store.meta_get('last_assigned_check'):
            return _baseline(store, cfg, r, snap, unseen, assigned_now)
        return 'No changes.'

    tickets = {t['facts']['iid']: t['facts'] for t in store.tickets()}
    fresh = [u for u in store.updates() if not u['reported']]
    for_you = [u for u in fresh if u['verdict'] in up.SHOWN or u['verdict'] is None]
    known = set(store.meta_get('known_assigned') or [])
    new_assigned = [i for i in assigned_now if i not in known]
    asks = _dismiss_asks(store)
    body, sig = _body(store, cfg, r, prev, rk.moved(prev, r, cfg))
    changed = bool(for_you or new_assigned or asks) or sig != store.meta_get('last_rendered')

    store.mark_seen([c['id'] for c in unseen])
    store.mark_updates_reported([u['comment_id'] for u in fresh])
    store.meta_set('known_assigned', assigned_now)
    for f, a in asks:
        store.set_action(f['iid'], 'dismiss', dict(a['data'], asked_hash=f['content_hash']))
    if not changed:
        return 'No changes.'
    store.save_ranking(snap)
    store.meta_set('last_rendered', sig)

    lines = []
    needs = up.grouped_lines(store, for_you)
    quiet = len(fresh) - len(for_you)
    if for_you and quiet:
        needs.append(f"- and {quiet} other new comment{'' if quiet == 1 else 's'} on your tickets, nothing for you")
    needs += [f"- {_link(tickets[i])} {tickets[i].get('title', '')}: newly assigned to you" for i in new_assigned]
    needs += [f"- {_link(f)} changed since you dismissed it: still not interested? (`tka undismiss {f['iid']}`)"
              for f, _ in asks]
    if needs:
        lines += ['## For you'] + needs
    lines += body
    return '\n'.join(lines).strip() or 'No changes.'


# -- list, show, why -------------------------------------------------------

TIER_WORDS = {'data_loss': 'possible data-loss bugs', 'dropped': 'dropped work', 'ready': 'ready to pick up',
              'clarify': 'waiting on clarification', 'stale_others': "others' stale tickets",
              'check_first': 'old bugs to check first', 'probably_fixed': 'probably fixed'}


def _empty_list(store, r, tier, filters):
    """Why a list is empty, in words: what was asked for, how much is judged yet, and which lists do have tickets."""
    what = TIER_WORDS.get(tier, tier)
    if filters:
        head = f"No ticket {what} matches {', '.join(filters)}."
    else:
        head = f'No ticket is {what} right now.' if tier == 'ready' else f'Nothing is in "{what}" right now.'
    total = len(store.tickets())
    judged = store.db.execute('SELECT COUNT(*) FROM judgments').fetchone()[0]
    lines = [head]
    if judged < total:
        lines.append(f'{judged} of {total} open tickets are judged so far; the rest are judged a batch at a time each cycle, '
                     'so this list fills in as they are.')
    others = [f"{TIER_WORDS.get(t, t)} {len(r[t])} (`tka list --tier {t}`)" for t in rk.TIERS if t != tier and r[t]]
    if others:
        lines.append('Lists with tickets: ' + '; '.join(others) + '.')
    return '\n'.join(lines)


def _filtered(rows, type_=None, pool=None, size=None):
    if type_:
        rows = [x for x in rows if (x.get('judgment') or {}).get('type') == type_ or x['facts'].get('type_hint') == type_]
    if pool:
        rows = [x for x in rows if x['facts'].get('pool') == pool]
    if size:
        rows = [x for x in rows if (x.get('judgment') or {}).get('size') == size]
    return rows


def _row(x, number):
    f, j = x['facts'], x.get('judgment') or {}
    text = _note_text(x)
    return {'number': number, 'iid': x['iid'], 'title': f.get('title', ''), 'url': f.get('web_url'),
            'pool': f.get('pool'), 'type': j.get('type') or f.get('type_hint'), 'size': j.get('size'),
            'why': list(x['reasons']), 'note': text,
            'backlog': any(a['kind'] == 'backlog' for a in x.get('actions') or [])}


def _backlogged(store, cfg, now, its):
    """Open backlogged tickets by the tier each would be in but for the backlog flag, best first."""
    releases = (store.meta_get('current_release'), store.meta_get('next_release'))
    by_tier = {}
    for it in its:
        if not any(a['kind'] == 'backlog' for a in it['actions']):
            continue
        t, extra = rk.classify(it, cfg, now, backlog=False)
        s, reasons = rk.score(it['facts'], it['judgment'], cfg, now, releases)
        by_tier.setdefault(t, []).append({'iid': it['facts']['iid'], 'score': s, 'reasons': extra + reasons,
                                          'facts': it['facts'], 'judgment': it['judgment'], 'actions': it['actions']})
    for rows in by_tier.values():
        rows.sort(key=lambda x: (-x['score'], x['iid']))
    return by_tier


DIGEST_SECTIONS = (('ready', 'picks', 'Top picks'), ('data_loss', 'data-loss', 'Data-loss bugs'),
                   ('dropped', 'dropped', SECTION_TITLES['dropped']),
                   ('stale_others', 'stale-others', SECTION_TITLES['stale_others']),
                   ('clarify', 'clarify', SECTION_TITLES['clarify']),
                   ('check_first', 'check-first', SECTION_TITLES['check_first']),
                   ('probably_fixed', 'probably-fixed', SECTION_TITLES['probably_fixed']))


def _clarify_why(x):
    j = x.get('judgment') or {}
    return (j.get('open_questions') or [None])[0] or '; '.join(x['reasons'][:1]) or 'unclear'


def _json_row(x, number, tier):
    row = _row(x, number)
    if tier == 'clarify':
        row['why'] = [_clarify_why(x)]
    return row


def list_data(store, cfg, now, type_=None, pool=None, size=None, tier=None, limit=20):
    """The list as data for Apiary's panel.

    Without a tier: the digest's sections in its order ("Newly pickable" depends on the last run, so it is
    left out), numbered as the digest numbers them. With a tier: that one section.
    """
    filters = (type_, pool, size)
    its = items(store)
    r = rk.rank(its, cfg, now, (store.meta_get('current_release'), store.meta_get('next_release')))
    backlogged = _backlogged(store, cfg, now, its)
    chosen = [s for s in DIGEST_SECTIONS if s[0] == tier] if tier else list(DIGEST_SECTIONS)
    sections, shown = [], 0
    for t, sid, title in chosen:
        rows = _filtered(r[t], *filters)[:limit]
        back = _filtered(backlogged.get(t, []), *filters)
        if not rows and not back:
            continue
        if rows:
            shown += 1
        sections.append({'id': sid, 'title': title,
                         'rows': [_json_row(x, f'{shown}.{n}', t) for n, x in enumerate(rows, start=1)],
                         'backlogged': [_json_row(x, None, t) for x in back]})
    return {'sections': sections}


def render_list(store, cfg, now, type_=None, pool=None, size=None, tier='ready', limit=20):
    r = ranked(store, cfg, now)
    rows = _filtered(r[tier], type_, pool, size)
    if not rows:
        filters = [f'{k} {v}' for k, v in (('type', type_), ('pool', pool), ('size', size)) if v]
        return _empty_list(store, r, tier, filters)
    lines = [f'## {tier} ({len(rows)})']
    for n, x in enumerate(rows[:limit], start=1):
        lines += _line(x, n)
    return '\n'.join(lines)


def _find(r, iid):
    for t in rk.TIERS:
        for x in r[t]:
            if x['iid'] == iid:
                return x
    return None


def render_show(store, cfg, now, iid):
    t = store.ticket(iid)
    if not t:
        return f'#{iid} is not tracked.'
    f = t['facts']
    x = _find(ranked(store, cfg, now), iid)
    j, c = store.judgment(iid), store.check(iid)
    lines = [f"## {_link(f)} {f.get('title', '')}",
             f"- state: {f.get('state')}, pool: {f.get('pool')}, labels: {', '.join(f.get('labels') or []) or 'none'}",
             f"- weight: {f.get('weight')}, release: {f.get('release')}, author: {f.get('author')}, "
             f"assignees: {', '.join(f.get('assignees') or []) or 'none'}",
             f"- list: {x['tier'] if x else 'not in any list'}" + (f", score {x['score']}" if x else '')]
    if x and x['reasons']:
        lines.append(f"- why: {'; '.join(x['reasons'])}")
    if j:
        d = j['data']
        lines.append(f"- judged{' (stale)' if j['stale'] else ''}: {d.get('type')}, {d.get('readiness')}, "
                     f"size {d.get('size')}, data loss {d.get('data_loss_risk')}, importance {d.get('importance')}")
        lines.append(f"- summary: {d.get('summary')}")
        for q in d.get('open_questions') or []:
            lines.append(f"- open question: {q}")
    else:
        lines.append('- not judged yet')
    if c:
        lines.append(f"- code check: {c['data'].get('still_applies')}: {c['data'].get('evidence')}")
    for w in f.get('wip') or []:
        lines.append(f"- WIP: {w.get('ref')} ({'yours' if w.get('mine') else w.get('author_email')}, "
                     f"{(w.get('last_commit_at') or '')[:10]})")
    for a in store.actions(iid):
        lines.append(f"- you: {a['kind']} {a['data']}")
    return '\n'.join(lines)


def render_why(store, cfg, now, a, b):
    r = ranked(store, cfg, now)
    xa, xb = _find(r, a), _find(r, b)
    missing = [i for i, x in ((a, xa), (b, xb)) if x is None]
    if missing:
        return ' '.join(f'#{i} is not in any list (excluded, unjudged, or not tracked: `tka show {i}`).'
                        for i in missing)
    return rk.why(xa, xb)


# -- user actions ----------------------------------------------------------

def dismiss(store, iid, reason=''):
    t = store.ticket(iid)
    store.set_action(iid, 'dismiss', {'reason': reason, 'hash': t['facts']['content_hash'] if t else None})


def undismiss(store, iid):
    store.clear_action(iid, 'dismiss')


NOTE_MAX = 2000


def note(store, iid, text):
    store.set_action(iid, 'note', {'text': text})


def clear_note(store, iid):
    store.clear_action(iid, 'note')


def backlog(store, iid):
    store.set_action(iid, 'backlog', {'since': now_iso()})


def unbacklog(store, iid):
    store.clear_action(iid, 'backlog')


def snooze(store, iid, days, now):
    store.set_action(iid, 'snooze', {'until': (now + timedelta(days=days)).date().isoformat()})


def link_wip(store, ref, iid):
    n = store.set_wip_iid(ref, iid)
    if n:
        store.set_action(iid, 'link_wip', {'ref': ref})
        t = store.ticket(iid)
        if t:
            t['facts']['wip'] = store.wip(iid)
            mine = [w['last_commit_at'] for w in t['facts']['wip'] if w.get('mine') and w.get('last_commit_at')]
            t['facts']['my_wip_last_at'] = max(mine) if mine else None
            store.upsert_ticket(t['raw'], t['facts'])
    return n
