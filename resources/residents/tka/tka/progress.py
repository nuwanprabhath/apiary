"""How far a long step has got, in `<state>/progress.json`, for Apiary's badge to show while it runs.

`{label, done, total, started_at, updated_at, stale_after_s}`. A step that dies leaves its file
behind; a reader ignores one not touched for `stale_after_s`. Writes are throttled and atomic.
"""

import json
import os
import time
from pathlib import Path

FILE = 'progress.json'
WRITE_EVERY_S = 0.5
SYNC_STALE_S = 180       # a sync writes after each ticket; two slow glab calls fit well inside this
BATCH_STALE_S = 1200     # judging writes once per recorded batch, and a batch can take minutes


def path(state_dir):
    return Path(state_dir) / FILE


def _write(state_dir, data):
    p = path(state_dir)
    tmp = p.with_name(p.name + f'.{os.getpid()}.tmp')
    tmp.write_text(json.dumps(data))
    os.replace(tmp, p)


def read(state_dir):
    try:
        return json.loads(path(state_dir).read_text())
    except (OSError, ValueError):
        return None


def clear(state_dir):
    try:
        path(state_dir).unlink()
    except OSError:
        pass


class Steps:
    """A loop over `total` items: `step()` after each, then `finish()`."""

    def __init__(self, state_dir, label, total, clock=time.time):
        self.dir, self.label, self.total, self.clock = state_dir, label, total, clock
        self.done = 0
        self.started = clock()
        self.last = 0.0
        if total > 0:
            self._save()

    def _save(self):
        now = self.clock()
        self.last = now
        _write(self.dir, {'label': self.label, 'done': self.done, 'total': self.total, 'started_at': self.started,
                          'updated_at': now, 'stale_after_s': SYNC_STALE_S})

    def step(self):
        self.done += 1
        if self.done >= self.total or self.clock() - self.last >= WRITE_EVERY_S:
            self._save()

    def finish(self):
        clear(self.dir)


def batches(state_dir, label, pending, recorded=0, clock=time.time):
    """A batch stage: `pending` items not yet handed out or recorded, `recorded` just stored.

    The first call of a stage starts it; later calls keep its start and count. None pending and
    nothing in flight ends it.
    """
    now = clock()
    cur = read(state_dir)
    fresh = cur and cur.get('label') == label and now - cur.get('updated_at', 0) < BATCH_STALE_S
    done = (cur['done'] if fresh else 0) + recorded
    started = cur['started_at'] if fresh else now
    total = max(done + pending, cur['total'] if fresh else 0)
    if done >= total:
        clear(state_dir)
        return
    _write(state_dir, {'label': label, 'done': done, 'total': total, 'started_at': started, 'updated_at': now,
                       'stale_after_s': BATCH_STALE_S})
