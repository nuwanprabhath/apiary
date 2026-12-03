import re
import unittest
from pathlib import Path

from tka import cli

ROOT = Path(__file__).resolve().parent.parent


def commands():
    return set(cli.build_parser()._subparsers._group_actions[0].choices)


class PromptsTest(unittest.TestCase):
    def test_named_subcommands_exist(self):
        known = commands()
        for name in ('RESIDENT.md',):
            text = (ROOT / name).read_text()
            named = set(re.findall(r'`tka ([a-z][a-z-]*)', text))
            self.assertTrue(named, name)
            self.assertEqual(named - known, set(), f'{name} names unknown tka commands')

    def test_hard_rules_present(self):
        for name in ('RESIDENT.md',):
            text = (ROOT / name).read_text().lower()
            self.assertIn('never write to gitlab', text)
            self.assertIn('never start work', text)


if __name__ == '__main__':
    unittest.main()
