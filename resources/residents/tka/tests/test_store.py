import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tka.store import Busy, Store


def facts(iid=1, h='h1', **kw):
    f = {'iid': iid, 'title': 't', 'state': 'open', 'pool': 'assigned', 'content_hash': h}
    f.update(kw)
    return f


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'tka.db'
        self.s = Store(self.path)

    def tearDown(self):
        self.s.close()
        self.tmp.cleanup()

    def test_processes_opening_a_new_store_at_once_all_succeed(self):
        db = Path(self.tmp.name) / 'race' / 'tka.db'
        db.parent.mkdir()
        code = f'from tka.store import Store; Store({str(db)!r}).close()'
        root = str(Path(__file__).resolve().parent.parent)
        procs = [subprocess.Popen([sys.executable, '-c', code], cwd=root, stderr=subprocess.PIPE, text=True) for _ in range(6)]
        errors = [p.communicate()[1] for p in procs if p.wait() != 0]
        self.assertEqual(errors, [])

    def test_schema_version(self):
        self.assertEqual(self.s.db.execute('PRAGMA user_version').fetchone()[0], 2)
        s2 = Store(self.path)
        self.assertEqual(s2.db.execute('PRAGMA user_version').fetchone()[0], 2)
        s2.close()

    def test_upsert_reports_change(self):
        self.assertTrue(self.s.upsert_ticket({'iid': 1}, facts()))
        self.assertFalse(self.s.upsert_ticket({'iid': 1}, facts()))
        self.assertTrue(self.s.upsert_ticket({'iid': 1}, facts(h='h2')))
        self.assertEqual(self.s.ticket(1)['facts']['content_hash'], 'h2')

    def test_judgment_staleness(self):
        self.s.upsert_ticket({'iid': 1}, facts(h='h1'))
        self.s.put_judgment(1, 'h1', 1, {'readiness': 'ready'})
        self.assertFalse(self.s.judgment(1, prompt_version=1)['stale'])
        self.s.upsert_ticket({'iid': 1}, facts(h='h2'))
        j = self.s.judgment(1, prompt_version=1)
        self.assertTrue(j['stale'])
        self.assertEqual(j['data']['readiness'], 'ready')
        self.assertTrue(self.s.judgment(1, prompt_version=2)['stale'])

    def test_comments_seen_once(self):
        notes = [{'id': 10, 'author': {'username': 'alice'}, 'created_at': '2026-01-01T00:00:00Z', 'body': 'hi'}]
        self.assertEqual(len(self.s.add_comments(1, notes)), 1)
        self.assertEqual(self.s.add_comments(1, notes), [])
        self.assertEqual([c['id'] for c in self.s.unseen_comments()], [10])
        self.s.mark_seen([10])
        self.assertEqual(self.s.unseen_comments(), [])

    def test_lock_busy(self):
        other = Store(self.path)
        with self.s.lock():
            with self.assertRaises(Busy):
                with other.lock():
                    pass
        with other.lock():
            pass
        other.close()

    def test_meta_runs_ranking(self):
        self.s.meta_set('k', {'a': 1})
        self.assertEqual(self.s.meta_get('k'), {'a': 1})
        self.assertIsNone(self.s.meta_get('missing'))
        rid = self.s.start_run('sweep')
        self.s.finish_run(rid, True, {'n': 2})
        self.assertEqual(self.s.last_run(ok=True)['kind'], 'sweep')
        self.s.save_ranking([{'iid': 1, 'tier': 'ready', 'position': 1}])
        self.assertEqual(self.s.last_ranking()[0]['iid'], 1)

    def test_wip_and_actions(self):
        self.s.replace_wip('/r', [{'repo': '/r', 'ref': 'refs/heads/1-x', 'iid': 1, 'mine': True,
                                   'kind': 'local', 'last_commit_at': '2026-01-01T00:00:00Z'},
                                  {'repo': '/r', 'ref': 'refs/heads/wip', 'iid': None, 'mine': True,
                                   'kind': 'local', 'last_commit_at': '2026-01-02T00:00:00Z'}])
        self.assertEqual(len(self.s.wip(1)), 1)
        self.assertEqual(self.s.orphan_wip()[0]['ref'], 'refs/heads/wip')
        self.s.replace_wip('/r', [])
        self.assertEqual(self.s.wip(), [])
        self.s.set_action(5, 'dismiss', {'reason': 'no'})
        self.assertEqual(self.s.actions(5)[0]['kind'], 'dismiss')
        self.s.clear_action(5, 'dismiss')
        self.assertEqual(self.s.actions(5), [])


if __name__ == '__main__':
    unittest.main()
