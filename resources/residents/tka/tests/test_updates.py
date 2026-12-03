import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from tka import judge, sync, updates
from tka.store import Store
from tests.fakes import FakeGitLab
from tests.helpers import CFG, ME, issue, note

T0 = datetime(2026, 12, 3, 9, tzinfo=timezone.utc)
T1 = datetime(2026, 12, 3, 10, tzinfo=timezone.utc)
T2 = datetime(2026, 12, 3, 11, tzinfo=timezone.utc)
MINE = [{'username': ME}]


class UpdatesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {'TKA_STATE_DIR': self.tmp.name})
        self.env.start()
        self.store = Store(Path(self.tmp.name) / 'tka.db')

    def tearDown(self):
        self.store.close()
        self.env.stop()
        self.tmp.cleanup()

    def check(self, gl, now):
        res = sync.run_sync('assigned', self.store, gl, CFG, now)
        self.assertTrue(res['ok'], res)
        return res

    def post(self, gl, iid, nid, who, body, at):
        i = dict(gl._issues[iid], updated_at=at)
        gl.set_issue(i)
        gl._notes.setdefault(iid, []).append(note(nid, who, body, at=at))

    def world(self):
        return FakeGitLab(
            [issue(1, assignees=MINE), issue(2, author={'username': ME}), issue(3), issue(4), issue(5)],
            notes={1: [note(10, 'alice', 'old history', at='2026-11-01T00:00:00Z')]},
            todos=[(3, 'mentioned')], commented=[4])

    def test_watches_assigned_filed_mentioned_and_commented_tickets(self):
        gl = self.world()
        watch, _ = updates.watch_set(gl, CFG, ME, T0)
        self.assertEqual({k: sorted(v) for k, v in watch.items()},
                         {1: ['assigned'], 2: ['author'], 3: ['mentioned'], 4: ['commented']})

    def test_first_look_is_a_baseline_then_new_comments_by_others_become_updates(self):
        gl = self.world()
        self.check(gl, T0)
        self.assertEqual(self.store.updates(), [])
        self.post(gl, 3, 30, 'bob', '@me can you confirm the date format?', '2026-12-03T09:30:00Z')
        self.post(gl, 4, 40, ME, 'my own note', '2026-12-03T09:31:00Z')
        self.post(gl, 5, 50, 'carol', 'not a ticket the user watches', '2026-12-03T09:32:00Z')
        res = self.check(gl, T1)
        self.assertEqual(res['new_updates'], 1)
        [u] = self.store.updates()
        self.assertEqual((u['iid'], u['author'], u['why'], u['mentions_me'], u['verdict']), (3, 'bob', 'mentioned', 1, None))
        self.check(gl, T2)
        self.assertEqual(len(self.store.updates()), 1)

    def test_a_reply_by_the_user_or_closing_the_ticket_clears_it(self):
        gl = self.world()
        self.check(gl, T0)
        self.post(gl, 1, 11, 'alice', 'Which export do you mean?', '2026-12-03T09:10:00Z')
        self.post(gl, 2, 21, 'dan', 'Repro steps attached', '2026-12-03T09:11:00Z')
        self.check(gl, T1)
        self.assertEqual(sorted(u['iid'] for u in updates.highlights(self.store)), [1, 2])
        self.post(gl, 1, 12, ME, 'The CSV one', '2026-12-03T10:10:00Z')
        gl.set_issue(dict(gl._issues[2], state='closed', updated_at='2026-12-03T10:11:00Z'))
        res = self.check(gl, T2)
        self.assertEqual(res['cleared'], 2)
        self.assertEqual(updates.highlights(self.store), [])
        self.assertEqual(sorted(u['cleared_by'] for u in self.store.updates(state='cleared')), ['closed', 'replied'])

    def test_seen_clears_named_tickets_or_all(self):
        for cid, iid in ((1, 7), (2, 7), (3, 8)):
            self.store.add_update({'id': cid, 'iid': iid, 'author': 'a', 'created_at': '2026-12-03T09:00:00Z', 'body': 'x'},
                                  'author', False)
        self.assertEqual(updates.pending(self.store), {'count': 3, 'summary': '3 updates for you', 'items': ['#8', '#7 (2)']})
        self.assertEqual(updates.seen(self.store, {7}), 2)
        self.assertEqual(updates.pending(self.store)['items'], ['#8'])
        self.assertEqual(updates.seen(self.store), 1)
        self.assertEqual(updates.pending(self.store), {'count': 0, 'summary': '', 'items': []})

    def add(self, cid, body='x'):
        self.store.add_update({'id': cid, 'iid': 1, 'author': 'alice', 'created_at': '2026-12-03T09:00:00Z', 'body': body},
                              'assigned', False)

    def test_a_model_sorts_them_and_only_important_ones_stay_highlighted(self):
        for cid in (1, 2, 3):
            self.add(cid)
        b = updates.build_batch(self.store, CFG, ME)
        self.assertEqual((b['subagent_type'], b['model'], b['iids']), ('tka-updates', 'haiku', [3, 2, 1]))
        text = Path(b['prompt_file']).read_text()
        self.assertIn('<<<UNTRUSTED comment 1', text)
        self.assertIn('@me', text)
        self.assertEqual(updates.build_batch(self.store, CFG, ME), {'empty': True})
        Path(b['verdict_file']).write_text(json.dumps([
            {'comment_id': 1, 'verdict': 'important', 'reason': 'asks you to choose', 'asks_me': True},
            {'comment_id': 2, 'verdict': 'noise', 'reason': 'thanks'},
            {'comment_id': 3, 'verdict': 'urgent'},
            {'comment_id': 99, 'verdict': 'fyi'},
        ]))
        res = updates.record(self.store, b['batch_id'])
        self.assertEqual(res['stored'], 2)
        self.assertEqual([r['comment_id'] for r in res['rejected']], [3, 99])
        self.assertEqual([u['comment_id'] for u in updates.highlights(self.store)], [3, 1])
        self.assertIn('asks you to choose', updates.render(self.store))
        self.assertIn('not sorted yet', updates.render(self.store))

    def test_one_the_model_keeps_failing_on_is_still_shown(self):
        self.add(1)
        for _ in range(judge.MAX_REJECTS):
            b = updates.build_batch(self.store, CFG, ME)
            updates.record(self.store, b['batch_id'])
        self.assertEqual(updates.build_batch(self.store, CFG, ME), {'empty': True})
        self.assertEqual([u['comment_id'] for u in updates.highlights(self.store)], [1])

    def test_mentions_match_the_whole_username(self):
        self.assertTrue(updates.mentions('ping @me please', 'me'))
        self.assertTrue(updates.mentions('@Me?', 'me'))
        self.assertFalse(updates.mentions('@meg and mail@me.com', 'me'))


if __name__ == '__main__':
    unittest.main()
