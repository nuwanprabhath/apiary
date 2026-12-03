"""SQLite store: tickets, comments, judgments, WIP, user actions, runs."""

import contextlib
import fcntl
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


class Busy(RuntimeError):
    """Another tka process holds the lock."""


MIGRATIONS = [
    """
    CREATE TABLE tickets (iid INTEGER PRIMARY KEY, raw TEXT NOT NULL, facts TEXT NOT NULL,
                          content_hash TEXT NOT NULL, state TEXT NOT NULL, pool TEXT, synced_at TEXT);
    CREATE TABLE comments (id INTEGER PRIMARY KEY, iid INTEGER NOT NULL, author TEXT, created_at TEXT,
                           body TEXT, seen INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX comments_iid ON comments(iid);
    CREATE TABLE judgments (iid INTEGER PRIMARY KEY, content_hash TEXT NOT NULL, prompt_version INTEGER NOT NULL,
                            data TEXT NOT NULL, recorded_at TEXT NOT NULL);
    CREATE TABLE checks (iid INTEGER PRIMARY KEY, content_hash TEXT NOT NULL, prompt_version INTEGER NOT NULL,
                         data TEXT NOT NULL, recorded_at TEXT NOT NULL);
    CREATE TABLE wip (repo TEXT NOT NULL, ref TEXT NOT NULL, iid INTEGER, data TEXT NOT NULL,
                      PRIMARY KEY (repo, ref));
    CREATE TABLE user_actions (iid INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL,
                               PRIMARY KEY (iid, kind));
    CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, started TEXT NOT NULL,
                       finished TEXT, ok INTEGER, counts TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE rankings (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, snapshot TEXT NOT NULL);
    """,
    """
    CREATE TABLE updates (comment_id INTEGER PRIMARY KEY, iid INTEGER NOT NULL, author TEXT, created_at TEXT,
                          body TEXT, why TEXT NOT NULL, mentions_me INTEGER NOT NULL DEFAULT 0,
                          verdict TEXT, reason TEXT, asks_me INTEGER NOT NULL DEFAULT 0,
                          state TEXT NOT NULL DEFAULT 'open', cleared_by TEXT, reported INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX updates_iid ON updates(iid);
    """,
]


def now_iso():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%fZ')


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(str(self.path), timeout=15)
        self.db.row_factory = sqlite3.Row
        self._lock_fh = None
        self._migrate()

    def close(self):
        self.db.close()

    def _migrate(self):
        # Several tka processes can open a new store at once (Apiary's badge check beside a command):
        # one migrates while the others wait, then they read the version it left.
        with open(str(self.path) + '.migrate.lock', 'w') as fh:
            fcntl.flock(fh, fcntl.LOCK_EX)
            try:
                version = self.db.execute('PRAGMA user_version').fetchone()[0]
                for i, script in enumerate(MIGRATIONS[version:], start=version + 1):
                    self.db.executescript(script)
                    self.db.execute(f'PRAGMA user_version = {i}')
                    self.db.commit()
            finally:
                fcntl.flock(fh, fcntl.LOCK_UN)

    @contextlib.contextmanager
    def lock(self):
        fh = open(str(self.path) + '.lock', 'w')
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            fh.close()
            raise Busy('another tka run is in progress')
        try:
            yield
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)
            fh.close()

    # -- tickets ---------------------------------------------------------

    def upsert_ticket(self, raw, facts):
        iid = facts['iid']
        row = self.db.execute('SELECT content_hash, facts FROM tickets WHERE iid=?', (iid,)).fetchone()
        changed = row is None or row['content_hash'] != facts['content_hash']
        self.db.execute(
            'INSERT INTO tickets (iid, raw, facts, content_hash, state, pool, synced_at) VALUES (?,?,?,?,?,?,?) '
            'ON CONFLICT(iid) DO UPDATE SET raw=excluded.raw, facts=excluded.facts, '
            'content_hash=excluded.content_hash, state=excluded.state, pool=excluded.pool, synced_at=excluded.synced_at',
            (iid, json.dumps(raw), json.dumps(facts), facts['content_hash'], facts.get('state', 'open'),
             facts.get('pool'), now_iso()))
        self.db.commit()
        return changed

    def _ticket_row(self, row):
        return {'raw': json.loads(row['raw']), 'facts': json.loads(row['facts'])}

    def ticket(self, iid):
        row = self.db.execute('SELECT raw, facts FROM tickets WHERE iid=?', (iid,)).fetchone()
        return self._ticket_row(row) if row else None

    def tickets(self, pools=None, state='open'):
        sql, args = 'SELECT raw, facts FROM tickets WHERE 1=1', []
        if state:
            sql += ' AND state=?'
            args.append(state)
        if pools:
            sql += f' AND pool IN ({",".join("?" * len(pools))})'
            args += list(pools)
        return [self._ticket_row(r) for r in self.db.execute(sql + ' ORDER BY iid', args)]

    def mark_gone(self, iid):
        t = self.ticket(iid)
        if not t:
            return
        t['facts']['state'] = 'closed'
        self.db.execute('UPDATE tickets SET state=?, facts=? WHERE iid=?', ('closed', json.dumps(t['facts']), iid))
        self.db.commit()

    # -- comments --------------------------------------------------------

    def add_comments(self, iid, notes):
        new = []
        for n in notes:
            cur = self.db.execute(
                'INSERT OR IGNORE INTO comments (id, iid, author, created_at, body) VALUES (?,?,?,?,?)',
                (n['id'], iid, n['author']['username'], n.get('created_at'), n.get('body', '')))
            if cur.rowcount:
                new.append(n)
        self.db.commit()
        return new

    def mark_seen(self, comment_ids):
        self.db.executemany('UPDATE comments SET seen=1 WHERE id=?', [(i,) for i in comment_ids])
        self.db.commit()

    def unseen_comments(self):
        return [dict(r) for r in self.db.execute(
            'SELECT id, iid, author, created_at, body FROM comments WHERE seen=0 ORDER BY created_at, id')]

    def comments_for(self, iids, after):
        if not iids:
            return []
        marks = ','.join('?' * len(iids))
        return [dict(r) for r in self.db.execute(
            f'SELECT id, iid, author, created_at, body FROM comments WHERE iid IN ({marks}) AND created_at > ? '
            'ORDER BY created_at, id', list(iids) + [after])]

    # -- updates for the user ----------------------------------------------

    def add_update(self, c, why, mentions_me):
        cur = self.db.execute(
            'INSERT OR IGNORE INTO updates (comment_id, iid, author, created_at, body, why, mentions_me) '
            'VALUES (?,?,?,?,?,?,?)',
            (c['id'], c['iid'], c['author'], c.get('created_at'), c.get('body') or '', why, 1 if mentions_me else 0))
        self.db.commit()
        return cur.rowcount > 0

    def updates(self, state='open', verdicts=None, untriaged=False):
        sql, args = 'SELECT * FROM updates WHERE 1=1', []
        if state:
            sql += ' AND state=?'
            args.append(state)
        if untriaged:
            sql += ' AND verdict IS NULL'
        if verdicts is not None:
            sql += f' AND (verdict IN ({",".join("?" * len(verdicts))}) OR verdict IS NULL)'
            args += list(verdicts)
        return [dict(r) for r in self.db.execute(sql + ' ORDER BY created_at DESC, comment_id DESC', args)]

    def set_update_verdict(self, comment_id, verdict, reason, asks_me):
        self.db.execute('UPDATE updates SET verdict=?, reason=?, asks_me=? WHERE comment_id=?',
                        (verdict, reason, 1 if asks_me else 0, comment_id))
        self.db.commit()

    def clear_updates(self, comment_ids, by):
        self.db.executemany("UPDATE updates SET state='cleared', cleared_by=? WHERE comment_id=? AND state='open'",
                            [(by, i) for i in comment_ids])
        self.db.commit()

    def mark_updates_reported(self, comment_ids):
        self.db.executemany('UPDATE updates SET reported=1 WHERE comment_id=?', [(i,) for i in comment_ids])
        self.db.commit()

    # -- judgments and checks ---------------------------------------------

    def _put_verdict(self, table, iid, content_hash, prompt_version, data):
        self.db.execute(
            f'INSERT INTO {table} (iid, content_hash, prompt_version, data, recorded_at) VALUES (?,?,?,?,?) '
            'ON CONFLICT(iid) DO UPDATE SET content_hash=excluded.content_hash, '
            'prompt_version=excluded.prompt_version, data=excluded.data, recorded_at=excluded.recorded_at',
            (iid, content_hash, prompt_version, json.dumps(data), now_iso()))
        self.db.commit()

    def _get_verdict(self, table, iid, prompt_version):
        row = self.db.execute(
            f'SELECT v.content_hash, v.prompt_version, v.data, v.recorded_at, t.content_hash AS cur '
            f'FROM {table} v LEFT JOIN tickets t ON t.iid = v.iid WHERE v.iid=?', (iid,)).fetchone()
        if not row:
            return None
        stale = row['content_hash'] != row['cur'] or (prompt_version is not None
                                                       and row['prompt_version'] != prompt_version)
        return {'data': json.loads(row['data']), 'stale': stale, 'content_hash': row['content_hash'],
                'prompt_version': row['prompt_version'], 'recorded_at': row['recorded_at']}

    def put_judgment(self, iid, content_hash, prompt_version, data):
        self._put_verdict('judgments', iid, content_hash, prompt_version, data)

    def judgment(self, iid, prompt_version=None):
        return self._get_verdict('judgments', iid, prompt_version)

    def put_check(self, iid, content_hash, prompt_version, data):
        self._put_verdict('checks', iid, content_hash, prompt_version, data)

    def check(self, iid, prompt_version=None):
        return self._get_verdict('checks', iid, prompt_version)

    def delete_verdicts(self, iid):
        self.db.execute('DELETE FROM judgments WHERE iid=?', (iid,))
        self.db.execute('DELETE FROM checks WHERE iid=?', (iid,))
        self.db.commit()

    def count_recorded_since(self, stage, iso_ts):
        table = 'judgments' if stage == 'judge' else 'checks'
        return self.db.execute(f'SELECT COUNT(*) FROM {table} WHERE recorded_at >= ?', (iso_ts,)).fetchone()[0]

    # -- WIP -------------------------------------------------------------

    def replace_wip(self, repo, refs):
        self.db.execute('DELETE FROM wip WHERE repo=?', (repo,))
        self.db.executemany('INSERT OR REPLACE INTO wip (repo, ref, iid, data) VALUES (?,?,?,?)',
                            [(repo, r['ref'], r.get('iid'), json.dumps(r)) for r in refs])
        self.db.commit()

    def wip(self, iid=None):
        if iid is None:
            rows = self.db.execute('SELECT data FROM wip ORDER BY repo, ref')
        else:
            rows = self.db.execute('SELECT data FROM wip WHERE iid=? ORDER BY repo, ref', (iid,))
        return [json.loads(r['data']) for r in rows]

    def orphan_wip(self):
        return [json.loads(r['data']) for r in
                self.db.execute('SELECT data FROM wip WHERE iid IS NULL ORDER BY repo, ref')]

    def set_wip_iid(self, ref_name, iid):
        """Tie a WIP ref (full ref or short name) to a ticket. Returns how many refs matched."""
        n = 0
        for r in self.db.execute('SELECT repo, ref, data FROM wip').fetchall():
            short = r['ref'].split('/', 2)[-1] if r['ref'].startswith('refs/') else r['ref']
            if ref_name in (r['ref'], short) or r['ref'].endswith('/' + ref_name):
                d = json.loads(r['data'])
                d['iid'] = iid
                self.db.execute('UPDATE wip SET iid=?, data=? WHERE repo=? AND ref=?',
                                (iid, json.dumps(d), r['repo'], r['ref']))
                n += 1
        self.db.commit()
        return n

    # -- user actions ------------------------------------------------------

    def set_action(self, iid, kind, data):
        self.db.execute('INSERT OR REPLACE INTO user_actions (iid, kind, data, at) VALUES (?,?,?,?)',
                        (iid, kind, json.dumps(data), now_iso()))
        self.db.commit()

    def clear_action(self, iid, kind):
        self.db.execute('DELETE FROM user_actions WHERE iid=? AND kind=?', (iid, kind))
        self.db.commit()

    def actions(self, iid=None):
        if iid is None:
            rows = self.db.execute('SELECT iid, kind, data, at FROM user_actions ORDER BY iid, kind')
        else:
            rows = self.db.execute('SELECT iid, kind, data, at FROM user_actions WHERE iid=? ORDER BY kind', (iid,))
        return [{'iid': r['iid'], 'kind': r['kind'], 'data': json.loads(r['data']), 'at': r['at']} for r in rows]

    # -- meta, runs, rankings ---------------------------------------------

    def meta_get(self, key, default=None):
        row = self.db.execute('SELECT value FROM meta WHERE key=?', (key,)).fetchone()
        return json.loads(row['value']) if row else default

    def meta_set(self, key, value):
        self.db.execute('INSERT OR REPLACE INTO meta (key, value) VALUES (?,?)', (key, json.dumps(value)))
        self.db.commit()

    def start_run(self, kind):
        cur = self.db.execute('INSERT INTO runs (kind, started) VALUES (?,?)', (kind, now_iso()))
        self.db.commit()
        return cur.lastrowid

    def finish_run(self, run_id, ok, counts):
        self.db.execute('UPDATE runs SET finished=?, ok=?, counts=? WHERE id=?',
                        (now_iso(), 1 if ok else 0, json.dumps(counts), run_id))
        self.db.commit()

    def last_run(self, ok=None, kind=None):
        sql, args = 'SELECT * FROM runs WHERE 1=1', []
        if ok is not None:
            sql += ' AND ok=?'
            args.append(1 if ok else 0)
        if kind:
            sql += ' AND kind=?'
            args.append(kind)
        row = self.db.execute(sql + ' ORDER BY id DESC LIMIT 1', args).fetchone()
        return dict(row) if row else None

    def save_ranking(self, snapshot):
        self.db.execute('INSERT INTO rankings (at, snapshot) VALUES (?,?)', (now_iso(), json.dumps(snapshot)))
        self.db.execute('DELETE FROM rankings WHERE id NOT IN (SELECT id FROM rankings ORDER BY id DESC LIMIT 20)')
        self.db.commit()

    def last_ranking(self):
        row = self.db.execute('SELECT snapshot FROM rankings ORDER BY id DESC LIMIT 1').fetchone()
        return json.loads(row['snapshot']) if row else []
