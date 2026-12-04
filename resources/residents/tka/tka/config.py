"""Config and state locations.

Config: $TKA_CONFIG or ~/.config/gitlab-ticket-agent/config.json, merged
over DEFAULTS. State: $TKA_STATE_DIR or ~/.local/state/gitlab-ticket-agent/.
"""

import json
import os
from pathlib import Path

DEFAULTS = {
    'gitlab_host': 'gitlab.com', 'project': None, 'username': None, 'repo_paths': [],
    'user_emails': None,  # None = `git config user.email` of each repo
    'lead_usernames': [], 'stakeholder_labels': [],
    'blocked_labels': ['Blocked'], 'clarification_labels': ['Need Clarification'],
    'in_progress_labels': ['In-Process', 'Doing'], 'done_labels': ['Done'],
    'type_labels': {'Bug': 'fix', 'Feature request': 'feature', 'Refactor': 'refactor',
                    'Documentation': 'docs', 'ci': 'ci-testing', 'Testing': 'ci-testing'},
    'bot_username_regex': r'(^project_\d+_bot|coderabbit|^ghost$|-bot$|bot$)',
    'branch_issue_regex': r'^(?:[\w.-]+/)?#?(\d+)-',
    'commit_issue_regex': r'(?<![\w/])#(\d+)\b',
    'target_branch_regex': r'^(main|master|develop)$',
    'wip_exclude_paths': [], 'wip_lookback_days': 180, 'dropped_after_days': 14,
    'stale_assignee_days': 90, 'fresh_bug_days': 60,
    'sweep_at': '06:00', 'assigned_check_hours': 3,
    'active_hours': {'days': [0, 1, 2, 3, 4], 'start': '09:00', 'end': '18:00'},
    'judge_model': 'sonnet', 'deep_judge_model': 'opus', 'judge_batch_size': 8,
    'max_judgments_per_sweep': 64, 'max_judgments_per_cycle': 16, 'max_code_checks_per_sweep': 8,
    'top_n': 7, 'current_release': None,
    'release_label_regex': r'^release::(\d+)\.(\d+)\.(\d+)$',
    'release_branch_regex': r'^(?:release/)?v?(\d+)\.(\d+)\.(\d+)$',
    'release_active_days': 30, 'someday_labels': [], 'live_branches': ['origin/main'],
    'weight_means': 'priority',
    'pause_judging_at_weekly_percent': None,  # None or 0: never; Apiary sets it from Scout's settings
    'retention_days': 30, 'watch_lookback_days': 60, 'updates_model': 'haiku', 'updates_batch_size': 12,
}

REQUIRED = ('project', 'repo_paths')


def config_path():
    return Path(os.environ.get('TKA_CONFIG') or Path.home() / '.config/gitlab-ticket-agent/config.json')


def load_config(path=None):
    path = Path(path) if path else config_path()
    if not path.exists():
        raise SystemExit(f'No config at {path}. Copy config.example.json there (install.sh does this).')
    cfg = dict(DEFAULTS)
    cfg.update(json.loads(path.read_text()))
    for key in REQUIRED:
        if not cfg.get(key):
            raise SystemExit(f'config {path}: "{key}" is required')
    if cfg['weight_means'] not in ('priority', 'effort'):
        raise SystemExit(f'config {path}: "weight_means" must be "priority" or "effort"')
    cfg['repo_paths'] = [str(Path(p).expanduser()) for p in cfg['repo_paths']]
    cfg['wip_exclude_paths'] = [str(Path(p).expanduser()) for p in cfg['wip_exclude_paths']]
    return cfg


USAGE_STALE_S = 3 * 3600


def weekly_usage(now_s, path=None):
    """The Claude weekly usage Apiary wrote beside the config before this cycle (`usage.json`), in
    percent; None when there is no such file, it says nothing, or it is older than USAGE_STALE_S."""
    path = Path(path) if path else config_path().parent / 'usage.json'
    try:
        u = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    pct, at = u.get('weekly_percent'), u.get('written_at')
    if not isinstance(pct, (int, float)) or not isinstance(at, (int, float)) or now_s - at > USAGE_STALE_S:
        return None
    return pct


def state_dir():
    d = Path(os.environ.get('TKA_STATE_DIR') or Path.home() / '.local/state/gitlab-ticket-agent')
    d.mkdir(parents=True, exist_ok=True)
    os.chmod(d, 0o700)
    return d
