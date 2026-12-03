"""Fetch tickets into the store: assigned (every few hours) and the daily sweep."""

import re
from datetime import timedelta

from tka import progress, release, retention, updates, wip
from tka.gitlab import GitLabError, NotFound
from tka.signals import facts as build_facts, human_notes, parse_ts
from tka.store import Busy

GITLAB_REPO = 'gitlab'  # WIP key for MR-based refs


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def _assignees(i):
    return [a['username'] for a in i.get('assignees') or []]


def pool_for(i, me, cfg, now, last_activity=None):
    names = _assignees(i)
    if me in names:
        return 'assigned'
    if not names:
        return 'unassigned'
    cut = now - timedelta(days=cfg['stale_assignee_days'])
    if parse_ts(i['updated_at']) >= cut:
        return 'other'
    if last_activity and parse_ts(last_activity) >= cut:
        return 'other'
    return 'stale_others'


def _changed(store, i):
    t = store.ticket(i['iid'])
    return t is None or t['raw'].get('updated_at') != i.get('updated_at') or t['facts']['state'] != 'open'


def refresh_ticket(store, gl, cfg, me, now, i, pool=None):
    """Fetch notes and MRs for one issue, store its facts. Returns (facts, new human comments by others).

    The first time a ticket is stored, its existing comments go in already read: they are history,
    not news (a ticket reassigned to the user would otherwise report its whole thread).
    """
    first_time = store.ticket(i['iid']) is None
    notes = gl.notes(i['iid'])
    mrs = gl.related_mrs(i['iid'])
    refs = store.wip(i['iid'])
    f = build_facts(i, notes, mrs, refs, cfg, me, now, pool or 'other')
    if pool is None:
        f['pool'] = pool_for(i, me, cfg, now, f['assignee_last_activity_at'])
    raw = dict(i, _notes=[{'id': n['id'], 'author': n['author'], 'created_at': n.get('created_at'),
                           'body': n.get('body') or ''} for n in human_notes(notes, cfg)],
               _mrs=f['related_mrs'])
    store.upsert_ticket(raw, f)
    others = [n for n in human_notes(notes, cfg) if n['author']['username'] != me]
    new = store.add_comments(i['iid'], others)
    if first_time:
        store.mark_seen([n['id'] for n in new])
        new = []
    return f, new


def _repool(store, iid, pool):
    t = store.ticket(iid)
    if t and t['facts']['pool'] != pool:
        t['facts']['pool'] = pool
        store.upsert_ticket(t['raw'], t['facts'])


def sync_assigned(store, gl, cfg, me, now):
    counts = {'updated': 0, 'new_comments': 0, 'gone': 0}
    current = gl.issues(assignee_username=me)
    ids = {i['iid'] for i in current}
    changed = {i['iid'] for i in current if _changed(store, i)}
    steps = progress.Steps(store.path.parent, 'Reading your tickets', len(changed))
    for i in current:
        if i['iid'] in changed:
            _, new = refresh_ticket(store, gl, cfg, me, now, i, pool='assigned')
            counts['updated'] += 1
            counts['new_comments'] += len(new)
            steps.step()
        else:
            _repool(store, i['iid'], 'assigned')
    steps.finish()
    for t in store.tickets(pools=['assigned']):
        iid = t['facts']['iid']
        if iid in ids:
            continue
        try:
            i = gl.issue(iid)
        except NotFound:
            i = None
        if i is None or i.get('state') == 'closed':
            store.mark_gone(iid)
            counts['gone'] += 1
        else:
            refresh_ticket(store, gl, cfg, me, now, i)
    return counts


def _mr_refs(gl, cfg, me):
    refs = []
    mrs = [m for m in gl.user_mrs(me, 'opened') if m.get('draft') or m.get('work_in_progress')]
    mrs += [m for m in gl.user_mrs(me, 'closed')]
    for m in mrs:
        iid = wip.issue_from_branch(m.get('source_branch') or '', cfg)
        if iid is None:
            found = re.findall(cfg['commit_issue_regex'], f"{m.get('title', '')} {m.get('description') or ''}")
            iid = int(found[0]) if found else None
        refs.append({'repo': GITLAB_REPO, 'ref': f"!{m['iid']}", 'kind': 'mr', 'iid': iid,
                     'author_email': None, 'last_commit_at': m.get('updated_at'),
                     'last_subject': m.get('title', ''), 'mine': True, 'web_url': m.get('web_url'),
                     'mr_state': 'draft' if m.get('state') == 'opened' else 'closed'})
    return refs


def _refresh_wip_facts(store):
    """Point every stored ticket's WIP facts at the WIP table, without touching its content hash."""
    by_iid = {}
    for r in store.wip():
        if r.get('iid') is not None:
            by_iid.setdefault(r['iid'], []).append(r)
    for t in store.tickets():
        f = t['facts']
        refs = by_iid.get(f['iid'], [])
        mine = [r['last_commit_at'] for r in refs if r.get('mine') and r.get('last_commit_at')]
        new_last = max(mine, key=parse_ts) if mine else None
        if f.get('wip') != refs or f.get('my_wip_last_at') != new_last:
            f['wip'] = refs
            f['my_wip_last_at'] = new_last
            store.upsert_ticket(t['raw'], f)


def sync_sweep(store, gl, cfg, me, now, scan=wip.scan_all):
    counts = {'unassigned': 0, 'stale_checked': 0, 'wip_refs': 0, 'wip_tickets': 0, 'gone': 0, 'warnings': []}

    since = iso(now - timedelta(days=cfg['wip_lookback_days']))
    merged = frozenset(m.get('source_branch') for m in gl.user_mrs(me, 'merged', updated_after=since)
                       if m.get('source_branch'))
    scanned = scan(cfg, now, True, merged_branches=merged)
    counts['warnings'] = scanned['warnings']
    by_repo = {p: [] for p in cfg['repo_paths']}
    for r in scanned['refs']:
        by_repo.setdefault(r['repo'], []).append(r)
    for repo, refs in by_repo.items():
        store.replace_wip(repo, refs)
    store.replace_wip(GITLAB_REPO, _mr_refs(gl, cfg, me))
    for a in store.actions():
        if a['kind'] == 'link_wip':
            store.set_wip_iid(a['data']['ref'], a['iid'])
    counts['wip_refs'] = len(store.wip())

    seen = set()
    for i in gl.issues(assignee_username=me):
        seen.add(i['iid'])
    unassigned = gl.issues(assignee_id='None')
    cut = now - timedelta(days=cfg['stale_assignee_days'])
    others = [i for i in gl.issues(assignee_id='Any') if me not in _assignees(i)]
    # Only the tickets that changed are fetched in detail (two calls each), so only they are counted.
    to_read = sum(1 for i in unassigned if _changed(store, i)) + sum(
        1 for i in others if _changed(store, i) and (parse_ts(i['updated_at']) < cut or store.ticket(i['iid'])))
    steps = progress.Steps(store.path.parent, 'Reading tickets', to_read)
    for i in unassigned:
        seen.add(i['iid'])
        if _changed(store, i):
            refresh_ticket(store, gl, cfg, me, now, i, pool='unassigned')
            counts['unassigned'] += 1
            steps.step()
        else:
            _repool(store, i['iid'], 'unassigned')
    for i in others:
        seen.add(i['iid'])
        if parse_ts(i['updated_at']) < cut:
            if _changed(store, i):
                refresh_ticket(store, gl, cfg, me, now, i)
                counts['stale_checked'] += 1
                steps.step()
        elif store.ticket(i['iid']) and _changed(store, i):
            refresh_ticket(store, gl, cfg, me, now, i)  # a teammate's ticket we track (the user's WIP): keep it current
            steps.step()
        else:
            _repool(store, i['iid'], 'other')
    steps.finish()

    wip_iids = {r['iid'] for r in store.wip() if r.get('iid') is not None}
    for iid in sorted(wip_iids):
        t = store.ticket(iid)
        if t and iid in seen and t['facts']['state'] == 'open':
            continue
        try:
            i = gl.issue(iid)
        except NotFound:
            continue
        if i.get('state') == 'closed':
            if t:
                store.mark_gone(iid)
            continue
        seen.add(iid)
        refresh_ticket(store, gl, cfg, me, now, i)
        counts['wip_tickets'] += 1

    for t in store.tickets():
        if t['facts']['iid'] not in seen:
            store.mark_gone(t['facts']['iid'])
            counts['gone'] += 1

    _refresh_wip_facts(store)

    activity = gl.mr_branch_activity(iso(now - timedelta(days=cfg['release_active_days'])))
    current = release.current_release(cfg, activity, now)
    versions = [t['facts'].get('release') for t in store.tickets()]
    store.meta_set('current_release', current)
    store.meta_set('next_release', release.next_release(current, versions))
    return counts


def run_sync(kind, store, gl, cfg, now, scan=wip.scan_all):
    try:
        with store.lock():
            run_id = store.start_run(kind)
            try:
                me = cfg.get('username') or gl.me()
                if kind == 'assigned':
                    counts = sync_assigned(store, gl, cfg, me, now)
                    counts.update(updates.collect(store, gl, cfg, me, now,
                                                  lambda i: refresh_ticket(store, gl, cfg, me, now, i)))
                else:
                    counts = sync_sweep(store, gl, cfg, me, now, scan=scan)
                    counts['pruned'] = retention.prune(store, cfg['retention_days'], now)['removed']
            except Exception as e:  # any failure: record it, advance nothing, retry next cycle
                msg = str(e) if isinstance(e, GitLabError) else f'{type(e).__name__}: {e}'
                store.finish_run(run_id, False, {'error': msg})
                return {'ok': False, 'error': msg}
            stamp = {'at': iso(now), 'local_date': now.astimezone().date().isoformat()}
            store.meta_set('last_assigned_check' if kind == 'assigned' else 'last_sweep', stamp)
            store.meta_set('me', me)
            store.finish_run(run_id, True, counts)
            return dict(counts, ok=True)
    except Busy:
        return {'ok': False, 'error': 'busy'}
