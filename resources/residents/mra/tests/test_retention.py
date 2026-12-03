import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from mra import cli


class RetentionTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.config = root / 'config.json'
        self.config.write_text(json.dumps({'project': 'g/p', 'repo_path': str(root / 'clone')}))
        self.state_dir = root / 'state'
        self.env = mock.patch.dict(os.environ, {'MRA_STATE_DIR': str(self.state_dir), 'MRA_CONFIG': str(self.config)})
        self.env.start()
        self.state_file = self.state_dir / 'g__p.json'

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def write(self, state):
        self.state_dir.mkdir(exist_ok=True)
        self.state_file.write_text(json.dumps(state))

    def run_cli(self, *argv):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            cli.main(list(argv))
        return buf.getvalue()

    def test_prune_forgets_mrs_not_seen_for_the_retention_but_keeps_ones_with_drafts_and_stamps_old_entries(self):
        self.write({'mrs': {
            '1': {'seen_at': '2026-01-01T00:00:00Z', 'snapshot': {'title': 'old'}},
            '2': {'seen_at': '2026-01-01T00:00:00Z'},
            '3': {'seen_at': '2099-01-01T00:00:00Z'},
            '4': {'snapshot': {'title': 'from before seen_at'}},
        }, 'drafts': {'2': {'sha': 'x'}}, 'seen_mention_ids': list(range(1005))})
        res = json.loads(self.run_cli('prune', '--older-than-days', '30'))
        state = json.loads(self.state_file.read_text())
        self.assertEqual(sorted(state['mrs']), ['2', '3', '4'])
        self.assertIn('seen_at', state['mrs']['4'])
        self.assertEqual(len(state['seen_mention_ids']), cli.MENTION_IDS_KEPT)
        self.assertEqual(state['seen_mention_ids'][-1], 1004)
        self.assertEqual(res, {'removed': 1 + 5, 'older_than_days': 30})

    def test_prune_with_no_state_writes_nothing(self):
        self.assertEqual(json.loads(self.run_cli('prune'))['removed'], 0)
        self.assertFalse(self.state_file.exists())

    def test_export_prints_the_whole_state(self):
        self.write({'mrs': {'7': {'snapshot': {'title': 'Fix export'}}}})
        doc = json.loads(self.run_cli('export'))
        self.assertEqual(doc['state']['mrs']['7']['snapshot']['title'], 'Fix export')

    def test_erase_needs_yes_then_removes_the_state_and_its_one_call_files(self):
        self.write({'mrs': {'7': {}}})
        (self.state_dir / 'approve.nonce').write_text('n')
        (self.state_dir / 'reply.md').write_text('r')
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.run_cli('erase')
        self.assertTrue(self.state_file.exists())
        self.assertIn('Erased', self.run_cli('erase', '--yes'))
        self.assertEqual(list(self.state_dir.iterdir()), [])


if __name__ == '__main__':
    unittest.main()
