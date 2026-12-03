import os
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from tka import wip
from tests.helpers import CFG

NOW = datetime.now(timezone.utc)


def git(repo, *args, email='me@example.com'):
    env = dict(os.environ, GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL=email, GIT_COMMITTER_NAME='t',
               GIT_COMMITTER_EMAIL=email, GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_SYSTEM='/dev/null')
    return subprocess.run(['git', '-C', str(repo), *args], check=True, capture_output=True, text=True, env=env).stdout


def commit(repo, name, msg, email='me@example.com'):
    (Path(repo) / name).write_text(msg)
    git(repo, 'add', name, email=email)
    git(repo, 'commit', '-qm', msg, email=email)


class PureTest(unittest.TestCase):
    def test_issue_from_branch(self):
        f = lambda n: wip.issue_from_branch(n, CFG)
        self.assertEqual(f('123-fix-x'), 123)
        self.assertEqual(f('#45-y'), 45)
        self.assertEqual(f('feature/67-z'), 67)
        self.assertEqual(f('origin/89-a'), 89)
        self.assertEqual(f('refs/heads/12-a'), 12)
        self.assertEqual(f('refs/remotes/origin/13-a'), 13)
        self.assertIsNone(f('wip/cache-prototype'))
        self.assertIsNone(f('release/1.2.3'))

    def test_issues_from_subject(self):
        f = lambda s: wip.issues_from_subject(s, CFG)
        self.assertEqual(f('fix: #12 and #345 stuff'), [12, 345])
        self.assertEqual(f('v1.2#3'), [])
        self.assertEqual(f('see group/project#7'), [])

    def test_parse_worktrees(self):
        text = ('worktree /a\nHEAD abc\nbranch refs/heads/main\n\n'
                'worktree /b\nHEAD def\ndetached\n\n')
        self.assertEqual(wip.parse_worktrees(text),
                         [{'path': '/a', 'branch': 'refs/heads/main', 'head': 'abc'},
                          {'path': '/b', 'branch': None, 'head': 'def'}])

    def test_parse_refs(self):
        line = 'refs/heads/1-x\tabc\t<me@example.com>\t2026-11-01T10:00:00+10:30\tfix: #1 thing\n'
        r = wip.parse_refs(line)[0]
        self.assertEqual(r['ref'], 'refs/heads/1-x')
        self.assertEqual(r['author_email'], 'me@example.com')
        self.assertEqual(r['last_commit_at'], '2026-11-01T10:00:00+10:30')
        self.assertEqual(r['subject'], 'fix: #1 thing')


class ScanTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self.tmp.name) / 'repo'
        self.repo.mkdir()
        git(self.repo, 'init', '-q', '-b', 'main')
        git(self.repo, 'config', 'user.email', 'me@example.com')
        commit(self.repo, 'a', 'init')
        self.cfg = dict(CFG, repo_paths=[str(self.repo)])

    def tearDown(self):
        self.tmp.cleanup()

    def branch(self, name, msg, email='me@example.com', merge=False):
        git(self.repo, 'checkout', '-q', '-b', name, 'main')
        commit(self.repo, name.replace('/', '_').replace('#', '_') + '.txt', msg, email=email)
        git(self.repo, 'checkout', '-q', 'main')
        if merge:
            git(self.repo, 'merge', '-q', '--no-ff', '-m', 'merge', name)

    def test_scan_finds_unmerged_mine(self):
        self.branch('12-thing', 'work on it')
        self.branch('13-done', 'finished', merge=True)
        self.branch('nobody-branch', '#14 wip', email='alice@example.com')
        res = wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False)
        by = {r['iid']: r for r in res['refs']}
        self.assertTrue(by[12]['mine'])
        self.assertFalse(by[14]['mine'])
        self.assertNotIn(13, by)
        self.assertEqual(by[12]['kind'], 'local')
        self.assertEqual(res['warnings'], [])

    def test_unlinked_branch_is_orphan(self):
        self.branch('wip/cache-prototype', 'try caching')
        refs = wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False)['refs']
        self.assertEqual([(r['ref'], r['iid']) for r in refs], [('refs/heads/wip/cache-prototype', None)])

    def test_scan_bad_paths_warn(self):
        plain = Path(self.tmp.name) / 'plain'
        plain.mkdir()
        self.branch('x/#15-ünïcode', 'unicode branch')
        cfg = dict(self.cfg, repo_paths=[str(Path(self.tmp.name) / 'missing'), str(plain), str(self.repo)])
        res = wip.scan_all(cfg, NOW, fetch=False)
        self.assertEqual(len(res['warnings']), 2)
        self.assertIn(15, [r['iid'] for r in res['refs']])

    def test_commit_link_uses_most_mentioned(self):
        git(self.repo, 'checkout', '-q', '-b', 'fix/something', 'main')
        commit(self.repo, 'f1', 'fix: #20 start')
        commit(self.repo, 'f2', 'chore: skip hooks, see #99')
        commit(self.repo, 'f3', 'fix: #20 finish')
        git(self.repo, 'checkout', '-q', 'main')
        r = wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False)['refs'][0]
        self.assertEqual(r['iid'], 20)
        self.assertEqual(r['linked_by'], 'commits')

    def test_squash_merged_branch_skipped(self):
        self.branch('21-squashed', 'work')
        self.branch('22-open', 'work')
        res = wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False, merged_branches={'21-squashed'})
        self.assertEqual([r['iid'] for r in res['refs']], [22])
        self.assertEqual(res['refs'][0]['linked_by'], 'branch')

    def test_detached_worktree_skipped_cleanly(self):
        self.branch('16-x', 'w')
        git(self.repo, 'worktree', 'add', '-q', '--detach', str(Path(self.tmp.name) / 'wt'), 'main')
        res = wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False)
        self.assertEqual(res['warnings'], [])
        self.assertEqual([r['iid'] for r in res['refs']], [16])

    def test_excluded_worktree_branch_skipped(self):
        self.branch('17-x', 'w')
        wt = Path(self.tmp.name) / 'mirror'
        git(self.repo, 'worktree', 'add', '-q', str(wt), '17-x')
        cfg = dict(self.cfg, wip_exclude_paths=[str(wt)])
        self.assertEqual(wip.scan_repo(str(self.repo), cfg, NOW, fetch=False)['refs'], [])
        kinds = [r['kind'] for r in wip.scan_repo(str(self.repo), self.cfg, NOW, fetch=False)['refs']]
        self.assertEqual(kinds, ['worktree'])


if __name__ == '__main__':
    unittest.main()
