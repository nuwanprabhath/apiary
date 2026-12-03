"""Shared builders for tests. Generic names only."""

from tka.config import DEFAULTS

ME = 'me'
CFG = dict(DEFAULTS, project='group/project', repo_paths=['/r'], lead_usernames=['lead1'],
           stakeholder_labels=['Feedback::Client'])


def issue(iid=1, **kw):
    base = {'iid': iid, 'title': f'Ticket {iid}', 'description': 'Do the thing.', 'state': 'opened',
            'labels': [], 'weight': None, 'author': {'username': 'alice'}, 'assignees': [],
            'created_at': '2026-11-01T00:00:00Z', 'updated_at': '2026-11-20T00:00:00Z',
            'web_url': f'https://gitlab.example/group/project/-/issues/{iid}'}
    base.update(kw)
    return base


def note(nid, who, body='x', system=False, at='2026-11-10T00:00:00Z'):
    return {'id': nid, 'author': {'username': who}, 'body': body, 'system': system, 'created_at': at}


def wipref(iid, mine=True, at='2026-11-01T00:00:00Z', ref='refs/heads/1-x', repo='/r', kind='local'):
    return {'repo': repo, 'ref': ref, 'kind': kind, 'iid': iid, 'author_email': 'me@example.com',
            'last_commit_at': at, 'last_subject': 'wip', 'mine': mine}
