import unittest
from datetime import datetime, timezone

from tka import signals
from tests.helpers import CFG, ME, issue, note, wipref

NOW = datetime(2026, 12, 3, tzinfo=timezone.utc)


class SignalsTest(unittest.TestCase):
    def test_hash_ignores_system_and_bot_notes(self):
        i = issue()
        base = [note(1, 'alice', 'hello')]
        h = signals.content_hash(i, base, CFG)
        self.assertEqual(h, signals.content_hash(i, base + [note(2, 'x', 'mentioned in merge request !5', system=True)], CFG))
        self.assertEqual(h, signals.content_hash(i, base + [note(3, 'project_1_bot', 'beep')], CFG))
        self.assertNotEqual(h, signals.content_hash(i, base + [note(4, 'bob', 'real')], CFG))
        self.assertEqual(h, signals.content_hash(dict(i, updated_at='2027-01-01T00:00:00Z'), base, CFG))
        self.assertNotEqual(h, signals.content_hash(dict(i, labels=['Bug']), base, CFG))

    def test_label_state_precedence(self):
        self.assertEqual(signals.label_state(['Blocked', 'Need Clarification'], CFG), 'blocked')
        self.assertEqual(signals.label_state(['Done', 'Blocked'], CFG), 'done')
        self.assertEqual(signals.label_state(['Need Clarification', 'In-Process'], CFG), 'clarify')
        self.assertEqual(signals.label_state([], CFG), 'ready')

    def test_type_hint_label_then_prefix(self):
        self.assertEqual(signals.type_hint(issue(labels=['Bug']), CFG), 'fix')
        self.assertEqual(signals.type_hint(issue(title='feat: x'), CFG), 'feature')
        self.assertIsNone(signals.type_hint(issue(title='Something'), CFG))

    def test_unanswered_question(self):
        q = [note(1, 'alice', 'Which endpoint should this use?')]
        self.assertTrue(signals.unanswered_question(q, CFG))
        self.assertFalse(signals.unanswered_question(q + [note(2, 'bob', 'The v2 one.', at='2026-11-11T00:00:00Z')], CFG))
        self.assertTrue(signals.unanswered_question(q + [note(3, 'alice', 'Also the docs.', at='2026-11-11T00:00:00Z')], CFG))
        self.assertTrue(signals.unanswered_question([note(1, 'alice', '@bob can you confirm the format')], CFG))
        self.assertFalse(signals.unanswered_question([note(1, 'alice', 'Done.\n```\nif x?\n```')], CFG))

    def test_facts_dropped_signals(self):
        mrs = [{'iid': 9, 'state': 'opened', 'updated_at': '2026-11-03T00:00:00Z', 'author': {'username': ME}}]
        f = signals.facts(issue(assignees=[{'username': ME}]), [], mrs, [wipref(1, at='2026-11-01T00:00:00Z')],
                          CFG, ME, NOW, 'assigned')
        self.assertEqual(f['my_wip_last_at'], '2026-11-01T00:00:00Z')
        self.assertFalse(f['open_mr_recent'])
        self.assertTrue(f['assigned_to_me'])
        recent = [dict(mrs[0], updated_at='2026-12-01T00:00:00Z')]
        self.assertTrue(signals.facts(issue(), [], recent, [], CFG, ME, NOW, 'unassigned')['open_mr_recent'])

    def test_facts_core_fields(self):
        i = issue(labels=['Bug', 'release::1.4.0', 'Feedback::Client'], weight=90, author={'username': 'lead1'},
                  assignees=[{'username': 'bob'}])
        f = signals.facts(i, [note(1, 'bob', 'looking', at='2026-11-15T00:00:00Z')], [], [], CFG, ME, NOW, 'stale_others')
        self.assertEqual(f['state'], 'open')
        self.assertEqual(f['type_hint'], 'fix')
        self.assertEqual(f['release'], '1.4.0')
        self.assertTrue(f['lead_author'])
        self.assertTrue(f['stakeholder'])
        self.assertEqual(f['weight'], 90)
        self.assertEqual(f['assignee_last_activity_at'], '2026-11-15T00:00:00Z')
        self.assertEqual(f['last_human_comment']['author'], 'bob')
        self.assertEqual(f['pool'], 'stale_others')
        self.assertEqual(signals.facts(dict(i, state='closed'), [], [], [], CFG, ME, NOW, 'x')['state'], 'closed')


if __name__ == '__main__':
    unittest.main()
