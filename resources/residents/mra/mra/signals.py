"""What Apiary's Regent should hear about, read from the state mra already stored (no network)."""
import re
from datetime import timedelta

from . import logic

PIPELINE_ASK_RE = re.compile(r'pipeline|run (the )?(e2e|tests|ci)', re.I)
STALE_DRAFTS = timedelta(days=2)


def _entry(kind, iid, project, snap, facts=None):
    return {'kind': kind, 'iid': iid, 'project': project, 'branch': snap.get('source_branch') or '',
            'facts': facts or {}}


def _asks_for_pipeline(snap):
    author = snap.get('author')
    return any(n.get('thread_resolved') is False and n.get('author') != author
               and PIPELINE_ASK_RE.search(n.get('body') or '')
               for n in snap.get('others_notes') or [])


def _from_mr(key, st, project):
    snap = st.get('snapshot') or {}
    iid = int(key)
    found = []
    if snap.get('has_conflicts'):
        found.append(_entry('conflict', iid, project, snap))
    pipe = snap.get('pipeline') or {}
    if pipe.get('status') == 'failed':
        found.append(_entry('pipelineFailed', iid, project, snap, {'pipeline': pipe.get('id')}))
    if _asks_for_pipeline(snap):
        found.append(_entry('pipelineRequested', iid, project, snap))
    return found


def _from_drafts(key, drafts, stamps, mrs, project, now):
    times = [logic.parse_time(t) for t in (stamps.get(key) or {}).values()]
    times = [t for t in times if t]
    if not (drafts and times and now - min(times) > STALE_DRAFTS):
        return []
    snap = (mrs.get(key) or {}).get('snapshot') or {}
    return [_entry('draftsStale', int(key), project, snap, {'drafts': len(drafts)})]


def collect(state, project, now):
    """Every signal the state holds; an entry that cannot be read is skipped, never the whole run."""
    found = []
    mrs = state.get('mrs') or {}
    for key, st in sorted(mrs.items(), key=lambda kv: str(kv[0])):
        try:
            found.extend(_from_mr(key, st, project))
        except (ValueError, TypeError, AttributeError):
            continue
    stamps = state.get('drafts_at') or {}
    for key, drafts in sorted((state.get('drafts') or {}).items(), key=lambda kv: str(kv[0])):
        try:
            found.extend(_from_drafts(key, drafts, stamps, mrs, project, now))
        except (ValueError, TypeError, AttributeError):
            continue
    return found
