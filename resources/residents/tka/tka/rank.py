"""Deterministic ranking: tiers, scores and the reasons behind them. Pure functions."""

from datetime import timedelta

from tka.constants import SCORE
from tka.release import release_factor
from tka.signals import parse_ts

TIERS = ('data_loss', 'dropped', 'ready', 'clarify', 'stale_others', 'check_first', 'probably_fixed')


def bucket_age(iso, now):
    t = parse_ts(iso)
    if t is None:
        return 'older'
    age = now - t
    if age <= timedelta(days=7):
        return 'week'
    if age <= timedelta(days=30):
        return 'month'
    return 'older'


def score(f, j, cfg, now, releases):
    total, reasons = 0.0, []

    def add(points, reason):
        nonlocal total
        if points:
            total += points
            reasons.append(reason)

    if cfg['weight_means'] == 'priority' and f.get('weight'):
        add(SCORE['weight'] * f['weight'] / 100, f"weight {f['weight']}")
    why, pts = release_factor(f.get('labels') or [], releases[0], releases[1], cfg)
    add(pts, why or 'release')
    if f.get('lead_author'):
        add(SCORE['lead_author'], f"filed by {f.get('author')}")
    if f.get('stakeholder'):
        add(SCORE['stakeholder'], 'stakeholder label')
    b = bucket_age(f.get('updated_at'), now)
    if b == 'week':
        add(SCORE['activity_week'], 'active this week')
    elif b == 'month':
        add(SCORE['activity_month'], 'active this month')
    size = (j or {}).get('size')
    if size:
        add(SCORE[f'size_{size}'], {'S': 'small', 'M': 'medium', 'L': 'large'}[size])
    if f.get('assigned_to_me'):
        add(SCORE['assigned_to_me'], 'assigned to you')
    return round(total, 2), reasons


def _excluded(it, now, backlog=True):
    f = it['facts']
    if f.get('state') != 'open' or f.get('label_state') == 'done' or f.get('open_mr_recent'):
        return True
    if f.get('label_state') == 'in_progress' and not f.get('my_wip_last_at'):
        return True  # someone is on it; with the user's own stale WIP it may be dropped work
    for a in it.get('actions') or []:
        if a['kind'] == 'dismiss' or (backlog and a['kind'] == 'backlog'):
            return True
        if a['kind'] == 'snooze' and (a['data'].get('until') or '') > now.date().isoformat():
            return True
    return False


def _old(f, cfg, now):
    created = parse_ts(f.get('created_at'))
    return created is None or now - created > timedelta(days=cfg['fresh_bug_days'])


def _dropped(f, cfg, now):
    last = parse_ts(f.get('my_wip_last_at'))
    return last is not None and now - last > timedelta(days=cfg['dropped_after_days'])


def _wip_reason(f):
    mine = sorted((w for w in f.get('wip') or [] if w.get('mine')), key=lambda w: w.get('last_commit_at') or '',
                  reverse=True)
    if not mine:
        return 'your work in progress'
    w = mine[0]
    via = ' (linked by its commit messages)' if w.get('linked_by') == 'commits' else ''
    return f"your {'MR' if w.get('kind') == 'mr' else 'branch'} {w.get('ref')}{via}, last commit {(w.get('last_commit_at') or '')[:10]}"


def _clarify_reasons(f, j):
    out = []
    if f.get('label_state') == 'blocked':
        out.append('labelled blocked')
    if f.get('label_state') == 'clarify':
        out.append('labelled as needing clarification')
    if f.get('unanswered_question') and f.get('last_human_comment'):
        out.append(f"unanswered question from {f['last_human_comment']['author']}")
    if j and j.get('readiness') in ('needs-clarification', 'blocked'):
        out.append(j['readiness'].replace('-', ' '))
    if j and j.get('open_questions'):
        out.append(j['open_questions'][0])
    return out


def _held_up(f, j):
    """Blocked or waiting on an answer, by label, by judgment, or by an unanswered question."""
    return (f.get('label_state') in ('blocked', 'clarify') or f.get('unanswered_question')
            or (j or {}).get('readiness') in ('needs-clarification', 'blocked'))


def classify(it, cfg, now, backlog=True):
    """Tier for one item, or None. Returns (tier, extra reasons). `backlog=False` ignores the backlog flag."""
    f, j, c = it['facts'], it.get('judgment'), it.get('check') or {}
    if _excluded(it, now, backlog):
        return None, []
    if not j:
        if not _dropped(f, cfg, now):
            return None, []
        return ('clarify', [_wip_reason(f)] + _clarify_reasons(f, j)) if _held_up(f, j) else ('dropped', [_wip_reason(f)])
    is_bug = j.get('type') == 'fix' or f.get('type_hint') == 'fix'
    if is_bug and c.get('still_applies') == 'no':
        return 'probably_fixed', [f"code check: {c.get('evidence', '')}".strip()]
    risk = j.get('data_loss_risk')
    if risk in ('possible', 'likely'):
        if not _old(f, cfg, now) or c.get('still_applies') == 'yes':
            why = f'{risk} data loss: {j.get("data_loss_evidence", "")}'.rstrip(': ')
            if _held_up(f, j):
                return 'clarify', [why] + _clarify_reasons(f, j)
            return 'data_loss', [why]
        return 'check_first', [f'old bug, {risk} data loss, not yet confirmed in current code']
    if _dropped(f, cfg, now):
        if _held_up(f, j):
            return 'clarify', [_wip_reason(f)] + _clarify_reasons(f, j)
        return 'dropped', [_wip_reason(f)]
    if f.get('pool') == 'stale_others':
        if j.get('importance') == 'high':
            return 'stale_others', [f"assigned to {', '.join(f.get('assignees') or [])}, no activity on it lately"]
        return None, []
    if f.get('pool') == 'other':
        return None, []
    clarify = _clarify_reasons(f, j)
    if f.get('label_state') in ('blocked', 'clarify') or j.get('readiness') in ('needs-clarification', 'blocked') \
            or f.get('unanswered_question'):
        return 'clarify', clarify
    return 'ready', []


def rank(items, cfg, now, releases):
    out = {t: [] for t in TIERS}
    for it in items:
        tier, extra = classify(it, cfg, now)
        if not tier:
            continue
        s, reasons = score(it['facts'], it.get('judgment'), cfg, now, releases)
        out[tier].append({'iid': it['facts']['iid'], 'tier': tier, 'score': s, 'reasons': extra + reasons,
                          'facts': it['facts'], 'judgment': it.get('judgment'), 'check': it.get('check'),
                          'actions': it.get('actions') or []})
    out['data_loss'].sort(key=lambda r: (r['judgment']['data_loss_risk'] != 'likely',
                                         -(parse_ts(r['facts']['created_at']).timestamp()), r['iid']))
    out['dropped'].sort(key=lambda r: (-(parse_ts(r['facts']['my_wip_last_at']).timestamp()), r['iid']))
    for t in ('ready', 'clarify', 'stale_others', 'check_first', 'probably_fixed'):
        out[t].sort(key=lambda r: (-r['score'], r['iid']))
    return out


def snapshot(ranked):
    return [{'iid': r['iid'], 'tier': t, 'position': n, 'score': r['score'], 'reasons': r['reasons'],
             'content_hash': r['facts'].get('content_hash')}
            for t in TIERS for n, r in enumerate(ranked[t], start=1)]


def _detail(prev, cur):
    if prev is None:
        return 'new to the list'
    if prev.get('content_hash') != cur['facts'].get('content_hash'):
        return 'ticket changed (new comment, labels or text)'
    added = [r for r in cur['reasons'] if r not in prev.get('reasons', [])]
    gone = [r for r in prev.get('reasons', []) if r not in cur['reasons']]
    if added or gone:
        parts = []
        if added:
            parts.append('now ' + ', '.join(added))
        if gone:
            parts.append('no longer ' + ', '.join(gone))
        return '; '.join(parts)
    return 'other tickets moved'


def moved(snap, ranked, cfg):
    n = cfg['top_n']
    prev = {s['iid']: s for s in snap}
    prev_top = {s['iid']: s['position'] for s in snap if s['tier'] == 'ready' and s['position'] <= n}
    cur_top = {r['iid']: (pos, r) for pos, r in enumerate(ranked['ready'][:n], start=1)}
    where = {r['iid']: t for t in TIERS for r in ranked[t]}
    out = {}
    for iid, (pos, r) in cur_top.items():
        p = prev.get(iid)
        if iid not in prev_top:
            src = f"from {p['tier']}" if p and p['tier'] != 'ready' else (f"up from #{p['position']}" if p else 'new')
            out[iid] = f'entered top picks ({src}): {_detail(p, r)}'
        elif prev_top[iid] != pos:
            out[iid] = f'#{prev_top[iid]} → #{pos}: {_detail(p, r)}'
    for iid in prev_top:
        if iid not in cur_top:
            out[iid] = f"left top picks (now {where.get(iid, 'off the list')})"
    return out


def why(a, b):
    ia, ib = TIERS.index(a['tier']), TIERS.index(b['tier'])
    if ia != ib:
        first, second = (a, b) if ia < ib else (b, a)
        return (f"#{first['iid']} is in {first['tier']}, #{second['iid']} is in {second['tier']}; "
                f"tiers rank in this order: {', '.join(TIERS)}.")
    first, second = (a, b) if (-a['score'], a['iid']) <= (-b['score'], b['iid']) else (b, a)
    return (f"Both in {a['tier']}. #{first['iid']} scores {first['score']} ({'; '.join(first['reasons']) or 'nothing'}). "
            f"#{second['iid']} scores {second['score']} ({'; '.join(second['reasons']) or 'nothing'}). "
            f"Difference {round(first['score'] - second['score'], 2)}.")
