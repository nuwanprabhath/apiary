import io
import unittest
from contextlib import redirect_stdout, redirect_stderr

from tka import cli


class CliTest(unittest.TestCase):
    def test_every_command_has_help(self):
        parser = cli.build_parser()
        names = list(parser._subparsers._group_actions[0].choices)
        for cmd in ('poll', 'sync', 'judge-batch', 'record', 'update', 'list', 'show', 'why', 'dismiss',
                    'undismiss', 'snooze', 'link-wip', 'rejudge', 'schedule'):
            self.assertIn(cmd, names)
        for cmd in names:
            with self.assertRaises(SystemExit) as cm, redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
                cli.main([cmd, '--help'])
            self.assertEqual(cm.exception.code, 0)


if __name__ == '__main__':
    unittest.main()
