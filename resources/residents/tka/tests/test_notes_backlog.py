import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout, redirect_stderr
from pathlib import Path
from unittest import mock

from tka import cli, report, updates
from tka.signals import facts as build_facts
from tka.store import Store
from tests.helpers import CFG, ME, issue
from tests.test_report import NOW, j


class NotesBacklogTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        config = Path(self.tmp.name) / 'config.json'
        config.write_text(json.dumps({'project': 'group/project', 'repo_paths': ['/r']}))
        self.env = mock.patch.dict(os.environ, {'TKA_STATE_DIR': self.tmp.name, 'TKA_CONFIG': str(config)})
        self.env.start()
        self.store = Store(Path(self.tmp.name) / 'tka.db')
        self.store.meta_set('baseline_done', True)
        self.add(1, weight=90)
        self.add(2, weight=10)

    def tearDown(self):
        self.store.close()
        self.env.stop()
        self.tmp.cleanup()

    def add(self, iid, **kw):
        i = issue(iid, **kw)
        f = build_facts(i, [], [], [], CFG, ME, NOW, 'unassigned')
        self.store.upsert_ticket(dict(i, _notes=[]), f)
        self.store.put_judgment(iid, f['content_hash'], 1, j())

    def reopen(self):
        self.store.close()
        self.store = Store(Path(self.tmp.name) / 'tka.db')

    def run_cli(self, *argv):
        self.store.close()
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = cli.main(list(argv))
        self.store = Store(Path(self.tmp.name) / 'tka.db')
        return code, out.getvalue(), err.getvalue()

    def picks(self):
        return [x['iid'] for x in report.ranked(self.store, CFG, NOW)['ready']]

    def test_note_set_and_clear(self):
        self.assertEqual(self.run_cli('note', '1', 'waiting', 'for', 'oom')[0], 0)
        self.assertEqual(self.store.actions(1)[0]['data'], {'text': 'waiting for oom'})
        self.run_cli('note', '1', '--clear')
        self.assertEqual(self.store.actions(1), [])

    def test_note_too_long_exits_2(self):
        code, _, err = self.run_cli('note', '1', 'x' * 2001)
        self.assertEqual(code, 2)
        self.assertIn('2000', err)

    def test_backlog_excludes_and_survives_a_ticket_change(self):
        self.assertEqual(self.picks(), [1, 2])
        self.assertEqual(self.run_cli('backlog', '1')[0], 0)
        self.assertEqual(self.picks(), [2])
        self.add(1, weight=95, title='changed')
        self.assertEqual(self.picks(), [2])
        self.run_cli('unbacklog', '1')
        self.assertEqual(self.picks(), [1, 2])

    def test_list_json_shape(self):
        report.note(self.store, 2, 'waiting on a fix')
        report.backlog(self.store, 1)
        sec = report.list_data(self.store, CFG, NOW)['sections'][0]
        self.assertEqual((sec['id'], sec['title']), ('picks', 'Top picks'))
        row = sec['rows'][0]
        self.assertEqual(set(row), {'number', 'iid', 'title', 'url', 'pool', 'type', 'size', 'why', 'note', 'backlog'})
        self.assertEqual((row['number'], row['iid'], row['note'], row['backlog']), ('1.1', 2, 'waiting on a fix', False))
        b = sec['backlogged'][0]
        self.assertEqual((b['iid'], b['number'], b['backlog']), (1, None, True))

    def add_data_loss(self):
        i = issue(3, created_at='2026-12-01T00:00:00Z')
        f = build_facts(i, [], [], [], CFG, ME, NOW, 'unassigned')
        self.store.upsert_ticket(dict(i, _notes=[]), f)
        self.store.put_judgment(3, f['content_hash'], 1, j(type='fix', data_loss_risk='likely'))

    def test_list_json_has_the_digest_sections(self):
        self.add_data_loss()
        d = report.list_data(self.store, CFG, NOW)
        self.assertEqual([s['id'] for s in d['sections']], ['picks', 'data-loss'])
        self.assertEqual(d['sections'][1]['title'], 'Data-loss bugs')
        self.assertEqual(d['sections'][1]['rows'][0]['number'], '2.1')
        report.backlog(self.store, 3)
        d = report.list_data(self.store, CFG, NOW)
        dl = d['sections'][1]
        self.assertEqual((dl['rows'], [b['iid'] for b in dl['backlogged']]), ([], [3]))
        self.assertEqual(len(report.list_data(self.store, CFG, NOW, tier='ready')['sections']), 1)

    def test_clarify_row_has_its_question_as_the_only_why(self):
        i = issue(4)
        f = build_facts(i, [], [], [], CFG, ME, NOW, 'unassigned')
        self.store.upsert_ticket(dict(i, _notes=[]), f)
        self.store.put_judgment(4, f['content_hash'], 1, j(readiness='needs-clarification', open_questions=['Which format?']))
        row = report.list_data(self.store, CFG, NOW)['sections'][-1]['rows'][0]
        self.assertEqual(row['why'], ['Which format?'])

    def test_digest_shows_the_note_under_a_clarify_ticket(self):
        i = issue(4)
        f = build_facts(i, [], [], [], CFG, ME, NOW, 'unassigned')
        self.store.upsert_ticket(dict(i, _notes=[]), f)
        self.store.put_judgment(4, f['content_hash'], 1, j(readiness='needs-clarification', open_questions=['Q?']))
        report.note(self.store, 4, 'ask the lead')
        lines, _ = report._body(self.store, CFG, report.ranked(self.store, CFG, NOW), [], {})
        self.assertIn('   note: ask the lead', lines)

    def test_list_json_leaves_the_list_numbers_alone(self):
        self.run_cli('list')
        self.assertEqual(self.store.meta_get('refs')['1.1'], 1)
        self.run_cli('list', '--json', '--tier', 'ready', '--limit', '1')
        self.add(3, weight=99)
        self.run_cli('list', '--json')
        self.assertEqual(self.run_cli('backlog', '1.1')[0], 0)
        self.assertEqual([a['kind'] for a in self.store.actions(1)], ['backlog'])

    def test_list_json_through_the_cli(self):
        code, out, _ = self.run_cli('list', '--json', '--limit', '1')
        self.assertEqual(code, 0)
        self.assertEqual(len(json.loads(out)['sections'][0]['rows']), 1)

    def test_markdown_list_shows_the_note(self):
        report.note(self.store, 1, 'waiting on a fix')
        self.assertIn('   note: waiting on a fix', report.render_list(self.store, CFG, NOW))

    def test_export_and_erase_cover_notes(self):
        report.note(self.store, 1, 'keep me')
        self.assertIn('keep me', self.run_cli('export')[1])
        self.run_cli('erase', '--yes')
        self.assertEqual(self.store.actions(), [])

    def test_highlights_empty_sentence(self):
        self.assertEqual(updates.render(self.store), 'No new comments on your tickets need you.')


if __name__ == '__main__':
    unittest.main()
