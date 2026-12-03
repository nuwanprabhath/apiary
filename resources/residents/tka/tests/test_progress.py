import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from tka import judge, progress, sync, updates
from tka.store import Store
from tests.fakes import FakeGitLab
from tests.helpers import CFG, ME, issue


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


class ProgressTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.env = mock.patch.dict(os.environ, {'TKA_STATE_DIR': self.tmp.name})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def test_a_loop_writes_its_count_throttled_and_removes_the_file_when_done(self):
        clock = Clock()
        steps = progress.Steps(self.dir, 'Reading tickets', 3, clock=clock)
        self.assertEqual(progress.read(self.dir)['done'], 0)
        steps.step()
        self.assertEqual(progress.read(self.dir)['done'], 0)  # under half a second: not written yet
        clock.t += 1
        steps.step()
        self.assertEqual({k: progress.read(self.dir)[k] for k in ('label', 'done', 'total', 'started_at')},
                         {'label': 'Reading tickets', 'done': 2, 'total': 3, 'started_at': 1000.0})
        steps.step()
        self.assertEqual(progress.read(self.dir)['done'], 3)  # the last step always writes
        steps.finish()
        self.assertIsNone(progress.read(self.dir))

    def test_an_empty_loop_writes_nothing(self):
        progress.Steps(self.dir, 'Reading tickets', 0)
        self.assertIsNone(progress.read(self.dir))

    def test_a_batch_stage_keeps_its_start_and_count_across_calls_until_it_is_done(self):
        clock = Clock()
        progress.batches(self.dir, 'Judging tickets', 20, clock=clock)
        clock.t += 60
        progress.batches(self.dir, 'Judging tickets', 12, clock=clock)  # a second batch handed out
        progress.batches(self.dir, 'Judging tickets', 0, recorded=8, clock=clock)
        p = progress.read(self.dir)
        self.assertEqual((p['done'], p['total'], p['started_at']), (8, 20, 1000.0))
        progress.batches(self.dir, 'Judging tickets', 0, recorded=12, clock=clock)
        self.assertIsNone(progress.read(self.dir))

    def test_another_stage_or_a_stale_file_starts_over(self):
        clock = Clock()
        progress.batches(self.dir, 'Judging tickets', 20, clock=clock)
        progress.batches(self.dir, 'Checking old bugs', 2, clock=clock)
        self.assertEqual(progress.read(self.dir)['total'], 2)
        clock.t += progress.BATCH_STALE_S + 1
        progress.batches(self.dir, 'Checking old bugs', 5, clock=clock)
        self.assertEqual((progress.read(self.dir)['total'], progress.read(self.dir)['started_at']), (5, clock.t))

    def test_a_sync_counts_the_tickets_it_reads_while_it_reads_them(self):
        store = Store(self.dir / 'tka.db')
        seen = []
        gl = FakeGitLab([issue(n) for n in (1, 2, 3)])
        real = gl.notes

        def notes(iid):
            seen.append(progress.read(self.dir))
            return real(iid)

        gl.notes = notes
        res = sync.run_sync('sweep', store, gl, CFG, datetime(2026, 12, 3, 12, tzinfo=timezone.utc),
                            scan=lambda *a, **k: {'refs': [], 'warnings': []})
        self.assertTrue(res['ok'], res)
        self.assertEqual([(p['label'], p['total']) for p in seen], [('Reading tickets', 3)] * 3)
        self.assertIsNone(progress.read(self.dir))
        store.close()

    def test_judging_and_sorting_report_their_batches(self):
        store = Store(self.dir / 'tka.db')
        for cid in (1, 2):
            store.add_update({'id': cid, 'iid': 1, 'author': 'a', 'created_at': '2026-12-03T09:00:00Z', 'body': 'x'}, 'author', False)
        b = updates.build_batch(store, dict(CFG, updates_batch_size=1), ME)
        self.assertEqual({k: progress.read(self.dir)[k] for k in ('label', 'done', 'total')},
                         {'label': 'Sorting new comments', 'done': 0, 'total': 2})
        Path(b['verdict_file']).write_text(json.dumps([{'comment_id': b['iids'][0], 'verdict': 'fyi', 'reason': 'r'}]))
        updates.record(store, b['batch_id'])
        self.assertEqual(progress.read(self.dir)['done'], 1)
        self.assertEqual(judge.STAGE_WORDS, {'judge': 'Judging tickets', 'check': 'Checking old bugs'})
        store.close()


if __name__ == '__main__':
    unittest.main()
