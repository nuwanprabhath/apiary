import unittest
from datetime import datetime, timezone

from tka import release
from tests.helpers import CFG

NOW = datetime(2026, 12, 3, tzinfo=timezone.utc)


def act(branch, days_ago):
    d = datetime.fromtimestamp(NOW.timestamp() - days_ago * 86400, timezone.utc)
    return {'target_branch': branch, 'updated_at': d.strftime('%Y-%m-%dT%H:%M:%SZ')}


class ReleaseTest(unittest.TestCase):
    def test_parse_version(self):
        self.assertEqual(release.parse_version('release/1.2.3', CFG['release_branch_regex']), (1, 2, 3))
        self.assertIsNone(release.parse_version('main', CFG['release_branch_regex']))

    def test_configured_current_wins(self):
        cfg = dict(CFG, current_release='1.4.0')
        self.assertEqual(release.current_release(cfg, [act('1.3.0', 1)], NOW), '1.4.0')

    def test_detected_lowest_active(self):
        acts = [act('1.3.0', 5), act('1.5.0', 2), act('1.2.0', 90), act('main', 1)]
        self.assertEqual(release.current_release(CFG, acts, NOW), '1.3.0')
        self.assertIsNone(release.current_release(CFG, [act('main', 1)], NOW))

    def test_next_release(self):
        self.assertEqual(release.next_release('1.4.0', ['1.2.0', '1.6.0', '1.5.0', None]), '1.5.0')
        self.assertIsNone(release.next_release(None, ['1.5.0']))

    def test_factor_cases(self):
        cfg = dict(CFG, someday_labels=['release::2.0.0'])
        f = lambda labels: release.release_factor(labels, '1.4.0', '1.5.0', cfg)[1]
        self.assertEqual(f(['release::1.4.0']), 25.0)
        self.assertEqual(f(['release::1.5.0']), 8.0)
        self.assertEqual(f(['release::1.2.0']), 0.0)
        self.assertEqual(f(['release::2.0.0']), -10.0)
        self.assertEqual(f([]), 0.0)
        self.assertIn('1.4.0', release.release_factor(['release::1.4.0'], '1.4.0', None, cfg)[0])


if __name__ == '__main__':
    unittest.main()
