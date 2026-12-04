import json
import os
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from tka import cli, retention
from tka.signals import facts as build_facts
from tka.store import Store
from tests.helpers import CFG, ME, issue, note

NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)


class RetentionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.env = mock.patch.dict(os.environ, {'TKA_STATE_DIR': self.tmp.name})
        self.env.start()
        self.store = Store(self.dir / 'tka.db')

    def tearDown(self):
        self.store.close()
        self.env.stop()
        self.tmp.cleanup()

    def add(self, iid, state='open', synced='2026-12-01T00:00:00Z'):
        f = build_facts(issue(iid), [], [], [], CFG, ME, NOW, 'unassigned')
        self.store.upsert_ticket(dict(issue(iid), _notes=[]), f)
        self.store.db.execute('UPDATE tickets SET state=?, synced_at=? WHERE iid=?', (state, synced, iid))
        self.store.put_judgment(iid, f['content_hash'], 1, {'type': 'fix'})
        self.store.add_comments(iid, [note(iid * 10, 'alice', 'old', at='2026-09-01T00:00:00Z'),
                                      note(iid * 10 + 1, 'alice', 'new', at='2026-12-02T00:00:00Z')])
        self.store.add_update({'id': iid * 10, 'iid': iid, 'author': 'alice', 'created_at': '2026-09-01T00:00:00Z', 'body': 'old'}, 'author', False)
        self.store.add_update({'id': iid * 10 + 1, 'iid': iid, 'author': 'alice', 'created_at': '2026-12-02T00:00:00Z', 'body': 'new'}, 'author', False)
        self.store.db.commit()

    def count(self, table, where='1=1'):
        return self.store.db.execute(f'SELECT COUNT(*) FROM {table} WHERE {where}').fetchone()[0]

    def test_prune_drops_closed_tickets_with_all_they_carry_and_old_comments_and_updates_but_keeps_open_tickets(self):
        self.add(1)
        self.add(2, state='closed', synced='2026-09-01T00:00:00Z')
        self.add(3, state='closed', synced='2026-11-30T00:00:00Z')
        res = retention.prune(self.store, 30, NOW)
        self.assertEqual([r[0] for r in self.store.db.execute('SELECT iid FROM tickets ORDER BY iid')], [1, 3])
        self.assertEqual(self.count('judgments', 'iid=2'), 0)
        # The open ticket keeps its old comment (each sync reads it again); the recently closed one loses its old one.
        self.assertEqual(self.count('comments'), 3)
        self.assertEqual(self.count('comments', "body='old'"), 1)
        self.assertEqual(self.count('comments', "body='old' AND iid=1"), 1)
        self.assertEqual(self.count('updates'), 2)
        self.assertEqual(res['by_kind']['closed_tickets'], 1)
        self.assertGreater(res['removed'], 0)
        self.assertEqual(retention.prune(self.store, 30, NOW)['removed'], 0)

    def test_a_sync_after_a_prune_finds_no_new_comments_on_an_open_ticket(self):
        self.add(1)
        retention.prune(self.store, 30, NOW)
        again = self.store.add_comments(1, [note(10, 'alice', 'old', at='2026-09-01T00:00:00Z'), note(11, 'alice', 'new', at='2026-12-02T00:00:00Z')])
        self.assertEqual(again, [])

    def test_prune_keeps_the_newest_runs_and_drops_old_batch_files_and_stale_reject_counts(self):
        self.add(1)
        for _ in range(25):
            self.store.db.execute("INSERT INTO runs (kind, started) VALUES ('sweep', '2026-01-01T00:00:00Z')")
        self.store.db.commit()
        self.store.meta_set('rejects', {'judge:1:stale-hash': 3, 'judge:99:x': 1})
        batches = self.dir / 'batches'
        batches.mkdir()
        # A batch's age is the hand-out time its meta records, from the clock prune reads too.
        for name, at in (('judge-old', time.time() - 2 * 86400), ('judge-new', time.time())):
            (batches / f'{name}.md').write_text('x')
            (batches / f'{name}.json').write_text(json.dumps({'stage': 'judge', 'iids': [], 'hashes': {}, 'at': at}))
        stray = batches / 'stray.md'  # no meta: its mtime decides
        stray.write_text('x')
        os.utime(stray, (time.time() - 2 * 86400,) * 2)
        retention.prune(self.store, 30, NOW)
        self.assertEqual(self.count('runs'), retention.RUNS_ALWAYS_KEPT)
        self.assertEqual(self.store.meta_get('rejects'), {})
        self.assertEqual(sorted(p.name for p in batches.iterdir()), ['judge-new.json', 'judge-new.md'])

    def test_export_holds_everything_it_keeps(self):
        self.add(1)
        doc = retention.export(self.store)
        self.assertEqual([t['iid'] for t in doc['tickets']], [1])
        self.assertEqual(doc['tickets'][0]['facts']['title'], 'Ticket 1')
        self.assertEqual(len(doc['comments']), 2)
        self.assertEqual(doc['judgments'][0]['data'], {'type': 'fix'})
        self.assertEqual(len(doc['updates_for_you']), 2)
        self.assertEqual(retention.summary(self.store)['open_tickets'], 1)

    def test_erase_deletes_the_store_and_its_files_but_not_while_a_sync_holds_it(self):
        self.add(1)
        (self.dir / 'batches').mkdir()
        (self.dir / 'batches' / 'b.md').write_text('x')
        (self.dir / 'progress.json').write_text('{}')
        with self.store.lock():
            self.assertFalse(retention.erase(self.dir))
        self.assertTrue((self.dir / 'tka.db').exists())
        self.store.close()
        self.assertTrue(retention.erase(self.dir))
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), [])
        self.store = Store(self.dir / 'tka.db')
        self.assertEqual(self.count('tickets'), 0)

    def test_the_erase_command_needs_yes(self):
        with mock.patch('tka.cli.load_config', return_value=CFG):
            self.assertEqual(cli.main(['erase']), 2)
            self.assertTrue((self.dir / 'tka.db').exists())


if __name__ == '__main__':
    unittest.main()
