"""What tka keeps, for how long, and how to see or erase it all.

tka mirrors GitLab tickets into `<state>/tka.db` so it reads each ticket once and remembers its
judgment. Open tickets stay while they are open (each sync re-reads them). Everything else is age-
limited by `prune`: closed tickets and all that hangs off them, comments of tickets no longer open, highlighted updates and
run records older than the cutoff, unrecorded batch files after a day, and the counters of rejected
verdicts for things that are gone. `export` writes all of it as one JSON document; `erase` deletes
the store and its files.
"""

import json
import time
from datetime import timedelta

from tka import judge, progress
from tka.store import Busy, Store, now_iso

DEFAULT_DAYS = 30
BATCH_FILES_KEPT_S = 24 * 3600
RUNS_ALWAYS_KEPT = 20
DB_FILES = ('tka.db', 'tka.db-journal', 'tka.db-wal', 'tka.db-shm', 'tka.db.lock', 'tka.db.migrate.lock')


def iso(dt):
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def _delete_where(db, table, where, args):
    return db.execute(f'DELETE FROM {table} WHERE {where}', args).rowcount


def prune(store, days, now, clock=time.time):
    """Removes what is older than `days`; returns how many rows and files went, by kind."""
    cut = iso(now - timedelta(days=days))
    db = store.db
    gone = [r['iid'] for r in db.execute("SELECT iid FROM tickets WHERE state='closed' AND synced_at < ?", (cut,))]
    removed = {'closed_tickets': len(gone)}
    if gone:
        marks = ','.join('?' * len(gone))
        for table in ('comments', 'judgments', 'checks', 'updates', 'user_actions', 'tickets'):
            removed[f'{table}_of_closed'] = _delete_where(db, table, f'iid IN ({marks})', gone)
    # An open ticket's comments stay while it is open, as the ticket does: each sync reads them
    # again, so deleting them only had the next sync store them anew and count them as new.
    removed['comments'] = _delete_where(db, 'comments', "created_at < ? AND iid NOT IN (SELECT iid FROM tickets WHERE state='open')", (cut,))
    removed['updates'] = _delete_where(db, 'updates', 'created_at < ?', (cut,))
    removed['runs'] = _delete_where(db, 'runs', f'started < ? AND id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT {RUNS_ALWAYS_KEPT})', (cut,))
    db.commit()
    removed['rejects'] = _prune_rejects(store)
    removed['batch_files'] = _prune_batches(store.path.parent / 'batches', clock())
    total = sum(removed.values())
    if total:
        db.execute('VACUUM')
    return {'removed': total, 'by_kind': {k: v for k, v in removed.items() if v}, 'older_than_days': days}


def _prune_rejects(store):
    rejects = store.meta_get('rejects', {})
    keep = {}
    for key, n in rejects.items():
        stage, ident, content = key.split(':', 2)
        if stage == 'updates':
            row = store.db.execute('SELECT 1 FROM updates WHERE comment_id=? AND verdict IS NULL', (int(ident),)).fetchone()
        else:
            row = store.db.execute('SELECT 1 FROM tickets WHERE iid=? AND content_hash=?', (int(ident), content)).fetchone()
        if row:
            keep[key] = n
    if len(keep) != len(rejects):
        store.meta_set('rejects', keep)
    return len(rejects) - len(keep)


def _batch_age_s(f, now_s):
    """How old a batch's file is, by the hand-out time its meta records (`judge.handed_out_at`),
    else by the file's mtime."""
    meta = f.parent / (f.name.split('.', 1)[0] + '.json')
    try:
        return now_s - judge.handed_out_at(meta, json.loads(meta.read_text()))
    except (OSError, ValueError):
        return now_s - f.stat().st_mtime


def _prune_batches(d, now_s):
    if not d.exists():
        return 0
    files = [f for f in d.iterdir() if f.is_file() and not f.name.startswith('.')]
    old = [f for f in files if _batch_age_s(f, now_s) > BATCH_FILES_KEPT_S]
    for f in old:
        f.unlink()
    return len(old)


def export(store):
    """Everything tka holds, as one JSON-ready document."""
    db = store.db
    rows = lambda sql: [dict(r) for r in db.execute(sql)]  # noqa: E731
    decode = lambda rs, *keys: [dict(r, **{k: json.loads(r[k]) for k in keys if r.get(k)}) for r in rs]  # noqa: E731
    return {
        'exported_at': now_iso(),
        'about': 'Tickets, comments and judgments the Scout resident (tka) keeps to rank tickets and highlight comments.',
        'tickets': decode(rows('SELECT iid, state, pool, synced_at, raw, facts FROM tickets ORDER BY iid'), 'raw', 'facts'),
        'comments': rows('SELECT * FROM comments ORDER BY created_at, id'),
        'judgments': decode(rows('SELECT * FROM judgments ORDER BY iid'), 'data'),
        'code_checks': decode(rows('SELECT * FROM checks ORDER BY iid'), 'data'),
        'updates_for_you': rows('SELECT * FROM updates ORDER BY created_at, comment_id'),
        'your_actions': decode(rows('SELECT * FROM user_actions ORDER BY iid, kind'), 'data'),
        'work_in_progress': decode(rows('SELECT * FROM wip ORDER BY repo, ref'), 'data'),
        'runs': decode(rows('SELECT * FROM runs ORDER BY id'), 'counts'),
    }


def summary(store):
    """How much it keeps: counts and the store's size on disk."""
    db = store.db
    count = lambda table, where='1=1': db.execute(f'SELECT COUNT(*) FROM {table} WHERE {where}').fetchone()[0]  # noqa: E731
    size = sum(p.stat().st_size for p in store.path.parent.glob('tka.db*') if p.is_file())
    return {'open_tickets': count('tickets', "state='open'"), 'closed_tickets': count('tickets', "state='closed'"),
            'comments': count('comments'), 'judgments': count('judgments'), 'updates_for_you': count('updates'),
            'runs': count('runs'), 'bytes': size}


def erase(state_dir):
    """Deletes the store, its batch files and its progress. Refuses while a sync holds the lock."""
    store = Store(state_dir / 'tka.db')
    try:
        with store.lock():
            store.close()
            for name in DB_FILES:
                p = state_dir / name
                if p.exists() and name != 'tka.db.lock':
                    p.unlink()
            batches = state_dir / 'batches'
            if batches.exists():
                for f in batches.iterdir():
                    f.unlink()
                batches.rmdir()
            progress.clear(state_dir)
    except Busy:
        store.close()
        return False
    lock = state_dir / 'tka.db.lock'
    if lock.exists():
        lock.unlink()
    return True
