"""Work in progress: unmerged branches and worktrees, tied to tickets where possible.

Read-only git, except an optional `git fetch --prune`.
"""

import os
import re
from collections import Counter
import subprocess
from datetime import timedelta
from pathlib import Path

from tka.signals import parse_ts

GIT_TIMEOUT_S = 30
REF_FORMAT = '%(refname)%09%(objectname)%09%(authoremail)%09%(committerdate:iso-strict)%09%(subject)'


class GitError(RuntimeError):
    pass


def _git(path, *args, timeout=GIT_TIMEOUT_S):
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0')
    try:
        p = subprocess.run(['git', '-C', str(path), *args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        raise GitError(f'git {" ".join(args)}: timed out')
    if p.returncode != 0:
        raise GitError(f'git {" ".join(args)}: {p.stderr.strip()[:300]}')
    return p.stdout


def short_name(ref):
    for prefix in ('refs/heads/', 'refs/remotes/origin/', 'refs/remotes/', 'origin/'):
        if ref.startswith(prefix):
            return ref[len(prefix):]
    return ref


def issue_from_branch(name, cfg):
    m = re.match(cfg['branch_issue_regex'], short_name(name))
    return int(m.group(1)) if m else None


def issues_from_subject(subject, cfg):
    return [int(x) for x in re.findall(cfg['commit_issue_regex'], subject or '')]


def parse_worktrees(porcelain):
    out, cur = [], None
    for line in porcelain.splitlines():
        if line.startswith('worktree '):
            cur = {'path': line[len('worktree '):], 'branch': None, 'head': None}
            out.append(cur)
        elif cur is not None and line.startswith('HEAD '):
            cur['head'] = line[5:]
        elif cur is not None and line.startswith('branch '):
            cur['branch'] = line[7:]
    return out


def parse_refs(text):
    refs = []
    for line in text.splitlines():
        parts = line.split('\t', 4)
        if len(parts) < 5:
            continue
        ref, sha, email, date, subject = parts
        refs.append({'ref': ref, 'sha': sha, 'author_email': email.strip('<>').lower(),
                     'last_commit_at': date, 'subject': subject})
    return refs


def _most_mentioned(subjects, cfg):
    """The ticket a branch's commits name most often; ties go to the one named first on the branch."""
    counts, first_seen = Counter(), {}
    for pos, s in enumerate(reversed(subjects)):  # git log is newest first
        for iid in issues_from_subject(s, cfg):
            counts[iid] += 1
            first_seen.setdefault(iid, pos)
    if not counts:
        return None
    return min(counts, key=lambda i: (-counts[i], first_seen[i]))


def _emails(path, cfg):
    if cfg.get('user_emails'):
        return {e.lower() for e in cfg['user_emails']}
    try:
        return {_git(path, 'config', 'user.email').strip().lower()} - {''}
    except GitError:
        return set()


def _under(path, roots):
    p = Path(path).resolve()
    return any(p == Path(r).resolve() or Path(r).resolve() in p.parents for r in roots)


def scan_repo(path, cfg, now, fetch, merged_branches=frozenset()):
    warnings = []
    if not Path(path).is_dir():
        return {'refs': [], 'warnings': [f'{path}: not found']}
    try:
        _git(path, 'rev-parse', '--git-dir')
    except GitError:
        return {'refs': [], 'warnings': [f'{path}: not a git repository']}
    if fetch:
        try:
            _git(path, 'fetch', '--prune', '--quiet', timeout=120)
        except GitError as e:
            warnings.append(f'{path}: fetch failed ({e}); using local refs')

    all_refs = parse_refs(_git(path, 'for-each-ref', f'--format={REF_FORMAT}', 'refs/heads', 'refs/remotes'))
    all_refs = [r for r in all_refs if not r['ref'].endswith('/HEAD')]
    targets = [r['ref'] for r in all_refs if re.match(cfg['target_branch_regex'], short_name(r['ref']))]
    if not targets:
        return {'refs': [], 'warnings': warnings + [f'{path}: no branch matches target_branch_regex']}

    unmerged = None
    for t in targets:
        names = {r['ref'] for r in parse_refs(_git(path, 'for-each-ref', f'--format={REF_FORMAT}',
                                                     f'--no-merged={t}', 'refs/heads', 'refs/remotes'))}
        unmerged = names if unmerged is None else unmerged & names

    worktrees = parse_worktrees(_git(path, 'worktree', 'list', '--porcelain'))
    main_wt = worktrees[0]['path'] if worktrees else str(path)
    wt_branch = {w['branch']: w['path'] for w in worktrees if w['branch'] and w['path'] != main_wt}
    excluded = {b for b, p in wt_branch.items() if _under(p, cfg['wip_exclude_paths'])}

    emails = _emails(path, cfg)
    cut = now - timedelta(days=cfg['wip_lookback_days'])
    local_names = {short_name(r['ref']) for r in all_refs if r['ref'].startswith('refs/heads/')}
    out = []
    for r in all_refs:
        ref = r['ref']
        if ref not in unmerged or ref in targets or ref in excluded or short_name(ref) in merged_branches:
            continue  # merged (including squash-merged MRs), a target, or a mirror
        is_remote = ref.startswith('refs/remotes/')
        if is_remote and short_name(ref) in local_names:
            continue  # the local branch already stands for it
        try:
            when = parse_ts(r['last_commit_at'])
        except ValueError:
            warnings.append(f'{path}: {ref}: unreadable date')
            continue
        if when < cut:
            continue
        iid = issue_from_branch(ref, cfg)
        linked_by = 'branch' if iid is not None else None
        if iid is None:
            try:
                subjects = _git(path, 'log', '-n', '20', '--format=%s', f'{targets[0]}..{ref}').splitlines()
            except GitError:
                subjects = []
            iid = _most_mentioned(subjects, cfg)
            linked_by = 'commits' if iid is not None else None
        mine = r['author_email'] in emails
        if not mine and iid is None:
            continue  # someone else's unlinked branch is not our business
        kind = 'worktree' if ref in wt_branch else ('remote' if is_remote else 'local')
        out.append({'repo': str(path), 'ref': ref, 'kind': kind, 'iid': iid,
                    'author_email': r['author_email'], 'last_commit_at': r['last_commit_at'],
                    'last_subject': r['subject'], 'mine': mine, 'linked_by': linked_by})
    return {'refs': out, 'warnings': warnings}


def scan_all(cfg, now, fetch, merged_branches=frozenset()):
    refs, warnings = [], []
    for path in cfg['repo_paths']:
        try:
            res = scan_repo(path, cfg, now, fetch, merged_branches)
        except GitError as e:
            res = {'refs': [], 'warnings': [f'{path}: {e}']}
        refs += res['refs']
        warnings += res['warnings']
    return {'refs': refs, 'warnings': warnings}
