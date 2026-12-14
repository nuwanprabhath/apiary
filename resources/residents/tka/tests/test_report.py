import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from tka import report
from tka.signals import facts as build_facts
from tka.store import Store
from tests.helpers import CFG, ME, issue, note, wipref

NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)


def j(**kw):
    d = {'type': 'feature', 'readiness': 'ready', 'open_questions': [], 'size': 'M', 'data_loss_risk': 'none',
         'data_loss_evidence': '', 'importance': 'normal', 'needs_code_check': False, 'summary': 's', 'why': 'w'}
    d.update(kw)
    return d


class ReportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.env = mock.patch.dict(os.environ, {'TKA_STATE_DIR': self.tmp.name})
        self.env.start()
        self.store = Store(Path(self.tmp.name) / 'tka.db')
        self.store.meta_set('baseline_done', True)

    def tearDown(self):
        self.store.close()
        self.env.stop()
        self.tmp.cleanup()

    def add(self, i, judgment=None, notes=(), pool='unassigned', wip=()):
        f = build_facts(i, list(notes), [], list(wip), CFG, ME, NOW, pool)
        self.store.upsert_ticket(dict(i, _notes=[]), f)
        if judgment:
            self.store.put_judgment(i['iid'], f['content_hash'], 1, judgment)
        return f

    def comment(self, iid, nid, who='alice', body='Can you look at this?'):
        self.store.add_comments(iid, [note(nid, who, body, at='2026-12-03T10:00:00Z')])

    def update(self, **kw):
        return report.render_update(self.store, CFG, NOW, **kw)

    def test_update_sections_order_and_omission(self):
        self.add(issue(1, assignees=[{'username': ME}]), j(), pool='assigned')
        self.add(issue(2, weight=50), j())
        self.add(issue(3), j(readiness='needs-clarification', open_questions=['Which format?']))
        self.store.add_update({'id': 10, 'iid': 1, 'author': 'alice', 'created_at': '2026-12-03T10:00:00Z',
                               'body': 'Can you look at this?'}, 'assigned', False)
        text = self.update()
        heads = [l for l in text.splitlines() if l.startswith('## ')]
        self.assertEqual(heads, ['## For you', '## Top picks', '## Needs clarification'])
        self.assertIn('Which format?', text)
        self.assertIn('[#1](https://gitlab.example/group/project/-/issues/1)', text)

    def test_update_no_changes(self):
        self.add(issue(2), j())
        self.update()
        self.assertEqual(self.update().strip(), 'No changes.')

    def test_update_reported_once_and_noise_only_counted(self):
        self.add(issue(1, assignees=[{'username': ME}]), j(), pool='assigned')
        self.store.add_update({'id': 10, 'iid': 1, 'author': 'alice', 'created_at': '2026-12-03T10:00:00Z',
                               'body': 'Can you look at the export?'}, 'assigned', False)
        self.store.set_update_verdict(10, 'important', 'asks you to look', True)
        self.store.add_update({'id': 11, 'iid': 1, 'author': 'bob', 'created_at': '2026-12-03T10:05:00Z',
                               'body': '+1'}, 'assigned', False)
        self.store.set_update_verdict(11, 'noise', 'a +1', False)
        text = self.update()
        self.assertIn('alice: "Can you look at the export?" (assigned to you; asks you to look)', text)
        self.assertNotIn('bob', text)
        self.assertIn('and 1 other new comment on your tickets, nothing for you', text)
        self.assertNotIn('alice', self.update())

    def test_baseline_first_run(self):
        self.store.meta_set('baseline_done', False)
        self.store.meta_set('last_sweep', {'at': '2026-12-03T06:00:00Z', 'local_date': '2026-12-03'})
        self.store.meta_set('last_assigned_check', {'at': '2026-12-03T09:00:00Z', 'local_date': '2026-12-03'})
        self.add(issue(1, assignees=[{'username': ME}]), j(), pool='assigned')
        for n in range(30):
            self.comment(1, 100 + n)
        text = self.update()
        self.assertIn('Baseline', text)
        self.assertNotIn('Can you look', text)
        self.assertEqual(self.store.unseen_comments(), [])
        self.assertIn('ready: 1', text)

    def test_newly_pickable(self):
        f = self.add(issue(4), j(readiness='needs-clarification'))
        self.update()
        self.store.put_judgment(4, f['content_hash'], 1, j())
        text = self.update()
        self.assertIn('## Newly pickable', text)

    def test_unlinked_branches_not_listed(self):
        self.add(issue(12), j())
        self.store.replace_wip('/r', [dict(wipref(None, ref='refs/heads/wip/cache-prototype',
                                                  at='2026-11-01T00:00:00Z'))])
        text = self.update()
        self.assertNotIn('Unlinked branches', text)
        self.assertNotIn('wip/cache-prototype', text)
        self.assertEqual(report.link_wip(self.store, 'wip/cache-prototype', 12), 1)
        self.assertEqual(self.store.orphan_wip(), [])
        self.assertEqual(self.store.wip(12)[0]['ref'], 'refs/heads/wip/cache-prototype')

    def test_dismissed_change_asked_once(self):
        self.add(issue(8), j())
        report.dismiss(self.store, 8, 'not mine')
        self.assertNotIn('#8', self.update())
        self.add(issue(8, description='changed'), j())
        self.assertIn('changed since you dismissed it', self.update())
        self.assertNotIn('changed since you dismissed it', self.update())

    def test_new_assignment_reported(self):
        self.add(issue(2), j())
        self.update()
        self.add(issue(5, assignees=[{'username': ME}]), j(), pool='assigned')
        self.assertIn('newly assigned', self.update())

    def test_list_filters(self):
        self.add(issue(1), j(type='fix', size='S'))
        self.add(issue(2), j(type='fix', size='L'))
        self.add(issue(3), j(type='feature', size='S'))
        text = report.render_list(self.store, CFG, NOW, type_='fix', size='S')
        self.assertIn('#1', text)
        self.assertNotIn('#2', text)
        self.assertNotIn('#3', text)

    def test_an_empty_list_says_why_and_which_lists_have_tickets(self):
        self.add(issue(1), j(readiness='needs-clarification', open_questions=['Which form?']))
        self.add(issue(2))
        self.add(issue(3))
        text = report.render_list(self.store, CFG, NOW)
        self.assertNotIn('matches.', text)
        self.assertIn('No ticket is ready to pick up right now.', text)
        self.assertIn('1 of 3 open tickets are judged so far', text)
        self.assertIn('waiting on clarification 1 (`tka list --tier clarify`)', text)
        self.assertIn('No ticket ready to pick up matches type fix, size S.', report.render_list(self.store, CFG, NOW, type_='fix', size='S'))

    def test_show_and_why(self):
        self.add(issue(1, weight=90), j())
        self.add(issue(2, weight=10), j())
        self.assertIn('weight 90', report.render_why(self.store, CFG, NOW, 1, 2))
        self.assertIn('ready', report.render_show(self.store, CFG, NOW, 1))
        self.assertIn('not in any list', report.render_why(self.store, CFG, NOW, 1, 99))


if __name__ == '__main__':
    unittest.main()
