import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from tka import sync
from tka.store import Store
from tests.fakes import FakeGitLab
from tests.helpers import CFG, ME, issue, note, wipref

NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
MINE = [{'username': ME}]


def no_wip(cfg, now, fetch, **kw):
    return {'refs': [], 'warnings': []}


class SyncTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / 'tka.db')

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def run_sync(self, kind, gl, scan=no_wip, now=NOW):
        return sync.run_sync(kind, self.store, gl, CFG, now, scan=scan)

    def test_assigned_first_run_collects(self):
        gl = FakeGitLab([issue(1, assignees=MINE), issue(2, assignees=MINE)],
                        notes={1: [note(10, 'alice', 'hi'), note(11, 'project_1_bot', 'beep'), note(12, ME, 'mine')]})
        res = self.run_sync('assigned', gl)
        self.assertTrue(res['ok'])
        self.assertEqual(res['updated'], 2)
        self.assertEqual(res['new_comments'], 0)  # first fetch: history goes in as read
        self.assertEqual(self.store.ticket(1)['facts']['pool'], 'assigned')
        self.assertIsNotNone(self.store.meta_get('last_assigned_check'))
        gl.set_issue(issue(1, assignees=MINE, updated_at='2026-12-03T13:00:00Z'))
        gl._notes[1].append(note(13, 'bob', 'new one', at='2026-12-03T13:00:00Z'))
        res = self.run_sync('assigned', gl)
        self.assertEqual(res['new_comments'], 1)

    def test_assigned_incremental_fetches_only_updated(self):
        gl = FakeGitLab([issue(1, assignees=MINE), issue(2, assignees=MINE)])
        self.run_sync('assigned', gl)
        gl.calls.clear()
        gl.set_issue(issue(2, assignees=MINE, updated_at='2026-12-03T13:00:00Z'))
        gl._notes[2] = [note(20, 'bob', 'news?', at='2026-12-03T13:00:00Z')]
        res = self.run_sync('assigned', gl, now=datetime(2026, 12, 3, 15, tzinfo=timezone.utc))
        self.assertEqual([c[1][0] for c in gl.calls if c[0] == 'notes'], [2])
        self.assertEqual(res['new_comments'], 1)

    def test_gone_ticket_marked(self):
        gl = FakeGitLab([issue(7, assignees=MINE), issue(8, assignees=MINE)])
        self.run_sync('assigned', gl)
        gl.remove_issue(7)
        gl.set_issue(issue(8, assignees=MINE, state='closed'))
        res = self.run_sync('assigned', gl)
        self.assertTrue(res['ok'])
        self.assertEqual(self.store.ticket(7)['facts']['state'], 'closed')
        self.assertEqual(self.store.ticket(8)['facts']['state'], 'closed')
        self.assertEqual(res['gone'], 2)

    def test_reassigned_ticket_changes_pool(self):
        gl = FakeGitLab([issue(9, assignees=MINE)])
        self.run_sync('assigned', gl)
        gl.set_issue(issue(9, assignees=[{'username': 'bob'}], updated_at='2026-12-03T13:00:00Z'))
        self.run_sync('assigned', gl)
        self.assertEqual(self.store.ticket(9)['facts']['pool'], 'other')

    def test_failure_keeps_meta(self):
        gl = FakeGitLab([issue(1, assignees=MINE), issue(2, assignees=MINE)],
                        notes={1: [note(10, 'alice', 'hi')]})
        self.run_sync('assigned', gl)
        before = self.store.meta_get('last_assigned_check')
        unseen = self.store.unseen_comments()
        gl.set_issue(issue(1, assignees=MINE, updated_at='2026-12-03T13:00:00Z'))
        gl.set_issue(issue(2, assignees=MINE, updated_at='2026-12-03T13:00:00Z'))
        gl.fail['notes'] = 4  # 2 calls in the first run, so this is the 2nd issue now
        res = self.run_sync('assigned', gl, now=datetime(2026, 12, 3, 15, tzinfo=timezone.utc))
        self.assertFalse(res['ok'])
        self.assertIn('notes failed', res['error'])
        self.assertEqual(self.store.meta_get('last_assigned_check'), before)
        self.assertEqual(self.store.last_run()['ok'], 0)
        self.assertEqual(self.store.unseen_comments(), unseen)

    def test_sweep_stale_others_only_old(self):
        bob = [{'username': 'bob'}]
        gl = FakeGitLab([issue(3, assignees=bob, updated_at='2026-11-23T00:00:00Z'),
                         issue(4, assignees=bob, updated_at='2026-05-17T00:00:00Z'),
                         issue(5)])
        res = self.run_sync('sweep', gl)
        self.assertTrue(res['ok'], res)
        noted = sorted(c[1][0] for c in gl.calls if c[0] == 'notes')
        self.assertEqual(noted, [4, 5])
        self.assertEqual(self.store.ticket(4)['facts']['pool'], 'stale_others')
        self.assertEqual(self.store.ticket(5)['facts']['pool'], 'unassigned')
        self.assertIsNone(self.store.ticket(3))

    def test_stale_by_ticket_activity_not_updated_at(self):
        bob = [{'username': 'bob'}]
        gl = FakeGitLab([issue(4, assignees=bob, updated_at='2026-05-17T00:00:00Z')],
                        mrs={4: [{'iid': 50, 'state': 'opened', 'updated_at': '2026-11-30T00:00:00Z',
                                  'author': {'username': 'bob'}}]})
        self.run_sync('sweep', gl)
        self.assertEqual(self.store.ticket(4)['facts']['pool'], 'other')

    def test_sweep_pulls_wip_tickets(self):
        gl = FakeGitLab([issue(30, assignees=[{'username': 'bob'}], updated_at='2026-12-01T00:00:00Z')])
        scan = lambda cfg, now, fetch, **kw: {'refs': [wipref(30, ref='refs/heads/30-x')], 'warnings': ['w']}
        res = self.run_sync('sweep', gl, scan=scan)
        t = self.store.ticket(30)['facts']
        self.assertEqual(t['pool'], 'other')
        self.assertEqual(t['my_wip_last_at'], '2026-11-01T00:00:00Z')
        self.assertEqual(res['warnings'], ['w'])

    def test_sweep_marks_closed_and_sets_releases(self):
        gl = FakeGitLab([issue(5), issue(6, labels=['release::1.5.0'])],
                        activity=[{'target_branch': '1.4.0', 'updated_at': '2026-12-01T00:00:00Z'}])
        self.run_sync('sweep', gl)
        gl.remove_issue(5)
        self.run_sync('sweep', gl, now=datetime(2026, 12, 4, 7, tzinfo=timezone.utc))
        self.assertEqual(self.store.ticket(5)['facts']['state'], 'closed')
        self.assertEqual(self.store.meta_get('current_release'), '1.4.0')
        self.assertEqual(self.store.meta_get('next_release'), '1.5.0')

    def test_sweep_records_my_mrs_as_wip(self):
        gl = FakeGitLab([issue(40)], user_mrs={'opened': [
            {'iid': 77, 'draft': True, 'source_branch': '40-feature', 'title': 'Draft: x', 'description': '',
             'updated_at': '2026-11-01T00:00:00Z', 'web_url': 'u', 'state': 'opened'}]})
        self.run_sync('sweep', gl)
        refs = self.store.wip(40)
        self.assertEqual([(r['kind'], r['mine']) for r in refs], [('mr', True)])

    def test_sweep_passes_merged_branches_to_scan(self):
        seen = {}
        def scan(cfg, now, fetch, merged_branches=frozenset()):
            seen['m'] = set(merged_branches)
            return {'refs': [], 'warnings': []}
        gl = FakeGitLab([issue(1)], user_mrs={'merged': [{'iid': 5, 'source_branch': '30-done'}]})
        self.run_sync('sweep', gl, scan=scan)
        self.assertEqual(seen['m'], {'30-done'})

    def test_concurrent_run_busy(self):
        with self.store.lock():
            other = Store(Path(self.tmp.name) / 'tka.db')
            res = sync.run_sync('assigned', other, FakeGitLab([]), CFG, NOW, scan=no_wip)
            other.close()
        self.assertEqual(res, {'ok': False, 'error': 'busy'})


if __name__ == '__main__':
    unittest.main()


class LinkWipSurvivesSweep(unittest.TestCase):
    def test_link_reapplied(self):
        from tka import report
        with tempfile.TemporaryDirectory() as d:
            store = Store(Path(d) / 'tka.db')
            gl = FakeGitLab([issue(12)])
            orphan = dict(wipref(None, ref='refs/heads/wip/cache-prototype'))
            scan = lambda cfg, now, fetch, **kw: {'refs': [dict(orphan)], 'warnings': []}
            sync.run_sync('sweep', store, gl, CFG, NOW, scan=scan)
            self.assertEqual(report.link_wip(store, 'wip/cache-prototype', 12), 1)
            sync.run_sync('sweep', store, gl, CFG, datetime(2026, 12, 4, 7, tzinfo=timezone.utc), scan=scan)
            self.assertEqual(store.orphan_wip(), [])
            self.assertEqual(store.ticket(12)['facts']['my_wip_last_at'], '2026-11-01T00:00:00Z')
            store.close()
