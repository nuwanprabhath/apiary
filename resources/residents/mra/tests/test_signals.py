import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from datetime import datetime, timezone

from mra import cli, signals as desk_signals
from tests import test_drafts


def snap(**over):
    base = {'author': 'ann', 'source_branch': 'feat/x', 'has_conflicts': False,
            'pipeline': {'id': 5, 'status': 'success'}, 'others_notes': []}
    base.update(over)
    return {'seen_at': '2026-12-12T00:00:00Z', 'snapshot': base}


class SignalsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.config = root / 'config.json'
        self.config.write_text(json.dumps({'project': 'g/p', 'repo_path': str(root / 'clone')}))
        self.state_dir = root / 'state'
        self.env = mock.patch.dict(os.environ, {'MRA_STATE_DIR': str(self.state_dir), 'MRA_CONFIG': str(self.config)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def signals(self, state):
        self.state_dir.mkdir(exist_ok=True)
        (self.state_dir / 'g__p.json').write_text(json.dumps(state))
        buf = io.StringIO()
        with mock.patch('urllib.request.urlopen', side_effect=AssertionError('network touched')), \
                mock.patch('subprocess.run', side_effect=AssertionError('process started')), \
                contextlib.redirect_stdout(buf):
            cli.main(['signals', '--json'])
        return json.loads(buf.getvalue())['signals']

    def test_reports_each_kind_from_the_stored_state_without_the_network(self):
        got = self.signals({'me': 'me', 'mrs': {
            '1': snap(has_conflicts=True),
            '2': snap(pipeline={'id': 9, 'status': 'failed'}, source_branch='feat/b'),
            '3': snap(others_notes=[{'author': 'bob', 'body': 'Please run the e2e', 'thread_resolved': False}]),
        }, 'drafts': {'4': {'7': 'abc'}}, 'drafts_at': {'4': {'7': '2026-01-01T00:00:00Z'}}})
        assert {(s['kind'], s['iid']) for s in got} == {
            ('conflict', 1), ('pipelineFailed', 2), ('pipelineRequested', 3), ('draftsStale', 4)}
        failed = next(s for s in got if s['kind'] == 'pipelineFailed')
        assert failed['project'] == 'g/p' and failed['branch'] == 'feat/b' and failed['facts'] == {'author': 'ann', 'mine': False, 'pipeline': 9}

    def test_each_signal_names_the_author_and_whether_the_mr_is_the_users(self):
        got = self.signals({'me': 'me', 'mrs': {'1': snap(has_conflicts=True), '2': snap(has_conflicts=True, author='me')}})
        facts = {s['iid']: s['facts'] for s in got}
        assert facts[1] == {'author': 'ann', 'mine': False}
        assert facts[2] == {'author': 'me', 'mine': True}

    def test_a_quiet_state_prints_no_signals(self):
        assert self.signals({'me': 'me', 'mrs': {'1': snap()}}) == []

    def test_a_published_draft_does_not_make_a_later_one_stale(self):
        state = {'me': 'me', 'mrs': {}, 'drafts': {'4': {'7': 'abc'}}, 'drafts_at': {'4': {'7': '2026-12-01T00:00:00Z'}}}
        gl = test_drafts.FakeGL()
        gl.drafts_list = [{'id': 7}]
        with test_drafts.action_nonce():
            test_drafts.run(['draft', 'publish', '!4'], gl, state)
        cli._record_draft(state, 4, 8, 'abc')
        state['drafts_at']['4']['8'] = '2026-12-03T12:00:00Z'
        three_days_on = datetime(2026, 12, 4, tzinfo=timezone.utc)
        assert desk_signals.collect(state, 'g/p', three_days_on) == []

    def test_a_deleted_draft_leaves_no_timestamp(self):
        state = {'me': 'me', 'mrs': {}, 'drafts': {'4': {'7': 'abc', '8': 'abc'}},
                 'drafts_at': {'4': {'7': '2026-12-01T00:00:00Z', '8': '2026-12-01T00:00:00Z'}}}
        test_drafts.run(['draft', 'delete', '!4', '7'], test_drafts.FakeGL(), state)
        assert state['drafts_at']['4'] == {'8': '2026-12-01T00:00:00Z'}

    def test_one_corrupt_entry_does_not_hide_the_good_ones(self):
        got = self.signals({'me': 'me', 'mrs': {'x': snap(has_conflicts=True), '1': snap(has_conflicts=True), '2': 'junk'},
                            'drafts': {'4': {'7': 'a'}, 'y': {'1': 'a'}},
                            'drafts_at': {'4': {'7': 'not a time'}, 'y': {'1': '2026-01-01T00:00:00Z'}}})
        assert [(s['kind'], s['iid']) for s in got] == [('conflict', 1)]

    def test_a_resolved_thread_or_the_authors_own_note_does_not_ask_for_a_pipeline(self):
        got = self.signals({'me': 'me', 'mrs': {
            '1': snap(others_notes=[{'author': 'bob', 'body': 'run the tests', 'thread_resolved': True}]),
            '2': snap(others_notes=[{'author': 'ann', 'body': 'run the tests', 'thread_resolved': False}]),
        }})
        assert got == []
