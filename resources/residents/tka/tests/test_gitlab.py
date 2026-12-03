import json
import subprocess
import unittest

from tka.gitlab import GitLab, GitLabError, NotFound


class FakeRunner:
    def __init__(self, results):
        self.results = list(results)
        self.calls = []

    def __call__(self, cmd, **kw):
        self.calls.append(cmd)
        rc, out, err = self.results.pop(0)
        return subprocess.CompletedProcess(cmd, rc, out, err)


def ok(obj):
    return (0, json.dumps(obj), '')


class GitLabTest(unittest.TestCase):
    def test_paged_stops_on_short_page(self):
        r = FakeRunner([ok([{}] * 100), ok([{}] * 100), ok([{}] * 3)])
        items = GitLab('gitlab.com', 'group/project', runner=r).paged('projects/x/issues')
        self.assertEqual(len(items), 203)
        self.assertEqual(len(r.calls), 3)

    def test_retry_once_then_error(self):
        r = FakeRunner([(1, '', 'boom 500'), (1, '', 'boom 500')])
        with self.assertRaises(GitLabError) as cm:
            GitLab('gitlab.com', 'group/project', runner=r).api('user')
        self.assertIn('boom 500', str(cm.exception))
        self.assertEqual(len(r.calls), 2)

    def test_retry_once_then_success(self):
        r = FakeRunner([(1, '', 'flaky'), ok({'username': 'me'})])
        self.assertEqual(GitLab('gitlab.com', 'group/project', runner=r).me(), 'me')

    def test_404_is_notfound(self):
        r = FakeRunner([(1, '', 'glab: 404 Not Found (HTTP 404)')])
        with self.assertRaises(NotFound):
            GitLab('gitlab.com', 'group/project', runner=r).issue(7)
        self.assertEqual(len(r.calls), 1)

    def test_never_sends_method_flag(self):
        r = FakeRunner([ok([]), ok({}), ok([]), ok([]), ok([]), ok([])])
        gl = GitLab('gitlab.com', 'group/project', runner=r)
        gl.issues(assignee_username='me')
        gl.issue(1)
        gl.notes(1)
        gl.related_mrs(1)
        gl.user_mrs('me', 'opened')
        gl.mr_branch_activity('2026-01-01T00:00:00Z')
        for cmd in r.calls:
            self.assertNotIn('-X', cmd)
            self.assertNotIn('--method', cmd)
            self.assertEqual(cmd[:2], ['glab', 'api'])

    def test_issues_query_params_encoded(self):
        r = FakeRunner([ok([])])
        GitLab('gitlab.com', 'group/project', runner=r).issues(assignee_id='None', updated_after='2026-01-01T00:00:00Z')
        path = r.calls[0][-1]
        self.assertIn('projects/group%2Fproject/issues?', path)
        self.assertIn('state=opened', path)
        self.assertIn('assignee_id=None', path)
        self.assertIn('updated_after=2026-01-01T00%3A00%3A00Z', path)


if __name__ == '__main__':
    unittest.main()
