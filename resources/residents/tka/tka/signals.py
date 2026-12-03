"""Deterministic facts about a ticket. Pure functions, no I/O."""

import hashlib
import json
import re
from datetime import datetime, timedelta

TITLE_PREFIXES = (('fix', 'fix'), ('feat', 'feature'), ('ci', 'ci-testing'), ('test', 'ci-testing'),
                  ('refactor', 'refactor'), ('docs', 'docs'))
CODE_BLOCK = re.compile(r'```.*?```', re.S)


def parse_ts(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00')) if s else None


def is_bot(username, cfg):
    return bool(username and re.search(cfg['bot_username_regex'], username, re.I))


def human_notes(notes, cfg):
    return [n for n in notes if not n.get('system') and not is_bot(n['author']['username'], cfg)]


def content_hash(issue, notes, cfg):
    payload = {
        'title': issue.get('title') or '',
        'description': issue.get('description') or '',
        'labels': sorted(issue.get('labels') or []),
        'state': issue.get('state'),
        'assignees': sorted(a['username'] for a in issue.get('assignees') or []),
        'notes': [(n['id'], n.get('body') or '') for n in human_notes(notes, cfg)],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def label_state(labels, cfg):
    labels = set(labels or [])
    for state, key in (('done', 'done_labels'), ('blocked', 'blocked_labels'),
                       ('clarify', 'clarification_labels'), ('in_progress', 'in_progress_labels')):
        if labels & set(cfg[key]):
            return state
    return 'ready'


def type_hint(issue, cfg):
    for label in issue.get('labels') or []:
        if label in cfg['type_labels']:
            return cfg['type_labels'][label]
    m = re.match(r'\s*(\w+)(\([^)]*\))?!?:', issue.get('title') or '')
    if m:
        for prefix, kind in TITLE_PREFIXES:
            if m.group(1).lower() == prefix:
                return kind
    return None


def label_version(labels, regex):
    best = None
    for label in labels or []:
        m = re.match(regex, label)
        if m:
            v = tuple(int(x) for x in m.groups()[:3])
            best = v if best is None or v > best else best
    return '.'.join(map(str, best)) if best else None


def _is_question(body):
    text = CODE_BLOCK.sub('', body or '').strip()
    if text.startswith('@'):
        return True
    sentences = [s for s in re.split(r'(?<=[.!?])\s+', text) if s.strip()]
    return any('?' in s for s in sentences[-3:])


def last_human_comment(notes, cfg):
    hs = human_notes(notes, cfg)
    if not hs:
        return None
    n = hs[-1]
    body = CODE_BLOCK.sub('', n.get('body') or '').strip()
    return {'author': n['author']['username'], 'at': n.get('created_at'),
            'excerpt': ' '.join(body.split())[:200], 'is_question': _is_question(n.get('body'))}


def unanswered_question(notes, cfg):
    hs = human_notes(notes, cfg)
    if not hs:
        return False
    # Walk back over the last asker's trailing comments; any of them asking counts.
    asker = hs[-1]['author']['username']
    for n in reversed(hs):
        if n['author']['username'] != asker:
            return False
        if _is_question(n.get('body')):
            return True
    return False


def assignee_last_activity(notes, mrs, wip, assignees):
    names = set(assignees)
    dates = [n.get('created_at') for n in notes if n['author']['username'] in names]
    dates += [m.get('updated_at') for m in mrs if (m.get('author') or {}).get('username') in names]
    dates += [w.get('last_commit_at') for w in wip if w.get('author_username') in names]
    dates = [d for d in dates if d]
    return max(dates, key=parse_ts) if dates else None


def facts(issue, notes, mrs, wip, cfg, me, now, pool):
    assignees = [a['username'] for a in issue.get('assignees') or []]
    labels = issue.get('labels') or []
    recent_cut = now - timedelta(days=cfg['dropped_after_days'])
    mine = [w for w in wip if w.get('mine') and w.get('last_commit_at')]
    lhc = last_human_comment(notes, cfg)
    return {
        'iid': issue['iid'],
        'title': issue.get('title') or '',
        'web_url': issue.get('web_url'),
        'state': 'closed' if issue.get('state') == 'closed' else 'open',
        'pool': pool,
        'label_state': label_state(labels, cfg),
        'type_hint': type_hint(issue, cfg),
        'weight': issue.get('weight'),
        'release': label_version(labels, cfg['release_label_regex']),
        'labels': labels,
        'created_at': issue.get('created_at'),
        'updated_at': issue.get('updated_at'),
        'author': (issue.get('author') or {}).get('username'),
        'lead_author': (issue.get('author') or {}).get('username') in cfg['lead_usernames'],
        'stakeholder': bool(set(labels) & set(cfg['stakeholder_labels'])),
        'assignees': assignees,
        'assigned_to_me': me in assignees,
        'last_human_comment': lhc,
        'unanswered_question': unanswered_question(notes, cfg),
        'open_mr_recent': any(m.get('state') == 'opened' and parse_ts(m.get('updated_at')) >= recent_cut
                              for m in mrs),
        'related_mrs': [{'iid': m.get('iid'), 'state': m.get('state'), 'updated_at': m.get('updated_at'),
                         'author': (m.get('author') or {}).get('username'), 'web_url': m.get('web_url')}
                        for m in mrs],
        'wip': wip,
        'my_wip_last_at': max((w['last_commit_at'] for w in mine), key=parse_ts) if mine else None,
        'assignee_last_activity_at': assignee_last_activity(notes, mrs, wip, assignees),
        'content_hash': content_hash(issue, notes, cfg),
    }
