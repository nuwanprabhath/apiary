import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from tka import cli
from tka.due import due, in_active_hours
from tests.helpers import CFG

try:
    from zoneinfo import ZoneInfo
    BERLIN = ZoneInfo('Europe/Berlin')
except Exception:  # pragma: no cover
    BERLIN = None

TZ = timezone(timedelta(hours=10))


def at(y, m, d, hh, mm=5, tz=TZ):
    return datetime(y, m, d, hh, mm, tzinfo=tz)


def stamp(dt):
    return {'at': dt.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'local_date': dt.date().isoformat()}


class DueTest(unittest.TestCase):
    def test_active_window_past_midnight_belongs_to_its_start_day(self):
        friday_night = {'days': [4], 'start': '22:00', 'end': '02:00'}
        self.assertTrue(in_active_hours(at(2026, 10, 30, 23), friday_night))  # Friday
        self.assertTrue(in_active_hours(at(2026, 10, 31, 1, 55), friday_night))  # Saturday
        self.assertFalse(in_active_hours(at(2026, 10, 31, 2), friday_night))
        self.assertFalse(in_active_hours(at(2026, 10, 30, 1), friday_night))  # Thursday's night

    def test_sweep_once_per_day(self):
        last = stamp(at(2026, 12, 2, 6, 1))
        self.assertNotIn('sweep', due(at(2026, 12, 3, 5, 59), last, None, CFG)['due'])
        self.assertIn('sweep', due(at(2026, 12, 3, 6, 1), last, None, CFG)['due'])
        last = stamp(at(2026, 12, 3, 6, 1))
        self.assertNotIn('sweep', due(at(2026, 12, 3, 7, 0), last, None, CFG)['due'])

    def test_machine_off_at_six(self):
        self.assertIn('sweep', due(at(2026, 12, 3, 10, 30), stamp(at(2026, 12, 1, 6)), None, CFG)['due'])

    def test_never_swept(self):
        self.assertIn('sweep', due(at(2026, 12, 6, 2), None, None, CFG)['due'])

    @unittest.skipIf(BERLIN is None, 'zoneinfo unavailable')
    def test_dst_day(self):
        last, runs = stamp(at(2026, 3, 28, 6, tz=BERLIN)), 0
        t = datetime(2026, 3, 28, 22, 0, tzinfo=timezone.utc)  # 23:00 local on the 28th
        for _ in range(26):
            local = t.astimezone(BERLIN)
            if 'sweep' in due(local, last, None, CFG)['due']:
                runs += 1
                last = stamp(local)
            t += timedelta(hours=1)
        self.assertEqual(runs, 1)

    def test_assigned_every_3h_inside_hours(self):
        last = stamp(at(2026, 12, 3, 9, 5))  # Thursday
        swept = stamp(at(2026, 12, 3, 6))
        self.assertNotIn('assigned_check', due(at(2026, 12, 3, 11, 5), swept, last, CFG)['due'])
        self.assertIn('assigned_check', due(at(2026, 12, 3, 12, 5), swept, last, CFG)['due'])
        sat_swept = stamp(at(2026, 12, 5, 6))
        self.assertNotIn('assigned_check', due(at(2026, 12, 5, 12, 5), sat_swept, last, CFG)['due'])
        always = dict(CFG, active_hours=None)
        self.assertIn('assigned_check', due(at(2026, 12, 5, 12, 5), sat_swept, last, always)['due'])

    def test_hourly_check_due_when_the_cycle_fires_a_moment_early(self):
        # Seen on a real install: the 15:30:03.711927 sync, then the next hourly cycle at 16:30:03.5.
        hourly = dict(CFG, assigned_check_hours=1, active_hours=None)
        swept = stamp(at(2026, 12, 5, 6))
        last = {'at': '2026-12-05T05:30:03.711927Z', 'local_date': '2026-12-05'}
        early = datetime(2026, 12, 5, 16, 30, 3, 500000, tzinfo=TZ)
        self.assertIn('assigned_check', due(early, swept, last, hourly)['due'])
        self.assertNotIn('assigned_check', due(early - timedelta(minutes=10), swept, last, hourly)['due'])

    def test_quiet_shape(self):
        r = due(at(2026, 12, 3, 11, 5), stamp(at(2026, 12, 3, 6)), stamp(at(2026, 12, 3, 9, 5)), CFG)
        self.assertEqual(r['due'], [])
        self.assertTrue(r['quiet'])
        self.assertTrue(r['reason'])
        self.assertEqual(set(r), {'due', 'quiet', 'reason'})


class PollCliTest(unittest.TestCase):
    def test_poll_and_schedule(self):
        with tempfile.TemporaryDirectory() as d:
            cfgp = Path(d) / 'c.json'
            cfgp.write_text(json.dumps({'project': 'group/project', 'repo_paths': [d]}))
            env = {'TKA_CONFIG': str(cfgp), 'TKA_STATE_DIR': str(Path(d) / 's')}
            with mock.patch.dict(os.environ, env):
                buf = io.StringIO()
                with redirect_stdout(buf):
                    self.assertEqual(cli.main(['poll']), 0)
                out = json.loads(buf.getvalue())
                self.assertEqual(out['due'][0], 'sweep')
                buf = io.StringIO()
                with redirect_stdout(buf):
                    cli.main(['poll', '--force'])
                self.assertEqual(json.loads(buf.getvalue())['due'], ['sweep', 'assigned_check'])
                buf = io.StringIO()
                with redirect_stdout(buf):
                    cli.main(['schedule'])
                self.assertEqual(buf.getvalue().strip(), '5 * * * *')


if __name__ == '__main__':
    unittest.main()
