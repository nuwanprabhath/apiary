import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from contextlib import redirect_stdout, redirect_stderr

from tka import cli, numbering
from tka.store import Store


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

    def test_a_list_number_reaches_the_command_as_its_ticket(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {'TKA_STATE_DIR': tmp}):
            store = Store(Path(tmp) / 'tka.db')
            numbering.numbered(store, '## Top picks\n1. #2598 a\n2. #2641 b')
            store.close()
            args = cli.build_parser().parse_args(['dismiss', '1.2', 'not', 'mine'])
            cli._resolve_tickets(args)
            self.assertEqual(args.iid, 2641)
            args = cli.build_parser().parse_args(['seen', '1.1', '#77'])
            cli._resolve_tickets(args)
            self.assertEqual(args.iid, [2598, 77])
            err = io.StringIO()
            with redirect_stderr(err):
                self.assertEqual(cli.main(['show', '4.4']), 2)
            self.assertIn('not an item in the last list', err.getvalue())


if __name__ == '__main__':
    unittest.main()
