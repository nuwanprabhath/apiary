import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from mra import cli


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
        assert failed['project'] == 'g/p' and failed['branch'] == 'feat/b' and failed['facts'] == {'pipeline': 9}

    def test_a_quiet_state_prints_no_signals(self):
        assert self.signals({'me': 'me', 'mrs': {'1': snap()}}) == []

    def test_a_resolved_thread_or_the_authors_own_note_does_not_ask_for_a_pipeline(self):
        got = self.signals({'me': 'me', 'mrs': {
            '1': snap(others_notes=[{'author': 'bob', 'body': 'run the tests', 'thread_resolved': True}]),
            '2': snap(others_notes=[{'author': 'ann', 'body': 'run the tests', 'thread_resolved': False}]),
        }})
        assert got == []
