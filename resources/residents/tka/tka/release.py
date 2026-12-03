"""Release versions: which is current, which is next, and what a label is worth."""

import re
from datetime import timedelta

from tka.constants import SCORE
from tka.signals import label_version, parse_ts


def parse_version(s, regex):
    m = re.match(regex, s or '')
    return tuple(int(x) for x in m.groups()[:3]) if m else None


def _v(s):
    return tuple(int(x) for x in s.split('.')) if s else None


def ticket_release(labels, cfg):
    return label_version(labels, cfg['release_label_regex'])


def current_release(cfg, branch_activity, now):
    if cfg.get('current_release'):
        return cfg['current_release']
    cut = now - timedelta(days=cfg['release_active_days'])
    versions = [parse_version(a['target_branch'], cfg['release_branch_regex'])
                for a in branch_activity if parse_ts(a['updated_at']) >= cut]
    versions = [v for v in versions if v]
    return '.'.join(map(str, min(versions))) if versions else None


def next_release(current, ticket_versions):
    if not current:
        return None
    above = sorted({_v(v) for v in ticket_versions if v and _v(v) > _v(current)})
    return '.'.join(map(str, above[0])) if above else None


def release_factor(labels, current, next_, cfg):
    if set(labels or []) & set(cfg['someday_labels']):
        return ('someday', SCORE['release_someday'])
    v = ticket_release(labels, cfg)
    if v and current and v == current:
        return (f'current release {v}', SCORE['release_current'])
    if v and next_ and v == next_:
        return (f'next release {v}', SCORE['release_next'])
    return ('', 0.0)
