import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tka import config


def write_cfg(d, obj):
    p = Path(d) / 'config.json'
    p.write_text(json.dumps(obj))
    return str(p)


class ConfigTest(unittest.TestCase):
    def test_defaults_merged(self):
        with tempfile.TemporaryDirectory() as d:
            cfg = config.load_config(write_cfg(d, {'project': 'group/project', 'repo_paths': ['~/r']}))
        self.assertEqual(cfg['top_n'], 7)
        self.assertEqual(cfg['repo_paths'], [str(Path.home() / 'r')])

    def test_missing_required_exits(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(SystemExit) as cm:
                config.load_config(write_cfg(d, {'project': 'group/project'}))
        self.assertIn('repo_paths', str(cm.exception))

    def test_env_paths(self):
        with tempfile.TemporaryDirectory() as d:
            st = Path(d) / 'state'
            with mock.patch.dict(os.environ, {'TKA_CONFIG': str(Path(d) / 'c.json'), 'TKA_STATE_DIR': str(st)}):
                self.assertEqual(config.config_path(), Path(d) / 'c.json')
                self.assertEqual(config.state_dir(), st)
            self.assertEqual(st.stat().st_mode & 0o777, 0o700)

    def test_unknown_weight_means_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(SystemExit):
                config.load_config(write_cfg(d, {'project': 'g/p', 'repo_paths': ['/r'], 'weight_means': 'size'}))


if __name__ == '__main__':
    unittest.main()
