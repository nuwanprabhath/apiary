import unittest
from datetime import datetime, timedelta, timezone

from tka import rank
from tests.helpers import CFG

NOW = datetime(2026, 12, 3, tzinfo=timezone.utc)
REL = ('1.4.0', '1.5.0')


def ts(days_ago):
    return (NOW - timedelta(days=days_ago)).strftime('%Y-%m-%dT%H:%M:%SZ')


def item(iid, judgment=True, check=None, actions=(), **fx):
    f = {'iid': iid, 'title': f'T{iid}', 'web_url': f'u/{iid}', 'state': 'open', 'pool': 'unassigned',
         'label_state': 'ready', 'type_hint': None, 'weight': None, 'release': None, 'labels': [],
         'created_at': ts(30), 'updated_at': ts(40), 'author': 'alice', 'lead_author': False,
         'stakeholder': False, 'assignees': [], 'assigned_to_me': False, 'last_human_comment': None,
         'unanswered_question': False, 'open_mr_recent': False, 'wip': [], 'my_wip_last_at': None,
         'assignee_last_activity_at': None, 'content_hash': f'h{iid}'}
    jx = {k[2:]: fx.pop(k) for k in list(fx) if k.startswith('j_')}
    f.update(fx)
    j = None
    if judgment:
        j = {'type': 'feature', 'readiness': 'ready', 'open_questions': [], 'size': 'M',
             'data_loss_risk': 'none', 'data_loss_evidence': '', 'importance': 'normal',
             'needs_code_check': False, 'summary': 's', 'why': 'w'}
        j.update(jx)
    return {'facts': f, 'judgment': j, 'check': check, 'actions': list(actions)}


def tiers(items, cfg=CFG, now=NOW):
    return rank.rank(items, cfg, now, REL)


def ids(lst):
    return [r['iid'] for r in lst]


class RankTest(unittest.TestCase):
    def test_release_beats_equal_but_not_clearly_better(self):
        a = item(1, weight=50, labels=['release::1.4.0'], release='1.4.0')
        b = item(2, weight=50)
        self.assertEqual(ids(tiers([b, a])['ready']), [1, 2])
        c = item(3, weight=100, lead_author=True, stakeholder=True)
        self.assertEqual(ids(tiers([a, c])['ready']), [3, 1])

    def test_someday_penalised(self):
        cfg = dict(CFG, someday_labels=['release::2.0.0'])
        r = tiers([item(1, labels=['release::2.0.0']), item(2)], cfg)
        self.assertEqual(ids(r['ready']), [2, 1])

    def test_old_data_loss_needs_check(self):
        old = dict(created_at=ts(400), j_type='fix', j_data_loss_risk='likely')
        self.assertEqual(ids(tiers([item(1, **old)])['check_first']), [1])
        self.assertEqual(ids(tiers([item(1, check={'still_applies': 'yes', 'evidence': ''}, **old)])['data_loss']), [1])
        self.assertEqual(ids(tiers([item(1, check={'still_applies': 'no', 'evidence': ''}, **old)])['probably_fixed']), [1])

    def test_fresh_data_loss_tier1(self):
        r = tiers([item(1, created_at=ts(10), j_type='fix', j_data_loss_risk='possible'),
                   item(2, created_at=ts(5), j_type='fix', j_data_loss_risk='likely')])
        self.assertEqual(ids(r['data_loss']), [2, 1])
        self.assertEqual(r['ready'], [])

    def test_dropped_tier(self):
        w = [{'ref': 'refs/heads/1-x', 'mine': True, 'last_commit_at': ts(20), 'kind': 'local'}]
        r = tiers([item(1, wip=w, my_wip_last_at=ts(20))])
        self.assertEqual(ids(r['dropped']), [1])
        self.assertIn('refs/heads/1-x', ' '.join(r['dropped'][0]['reasons']))
        fresh = tiers([item(1, wip=w, my_wip_last_at=ts(3))])
        self.assertEqual(fresh['dropped'], [])

    def test_unjudged_dropped_still_listed(self):
        r = tiers([item(1, judgment=False, my_wip_last_at=ts(20), wip=[{'ref': 'b', 'mine': True,
                                                                        'last_commit_at': ts(20)}]),
                   item(2, judgment=False)])
        self.assertEqual(ids(r['dropped']), [1])
        self.assertEqual(sum(len(v) for v in r.values()), 1)

    def test_exclusions(self):
        tomorrow = (NOW + timedelta(days=1)).strftime('%Y-%m-%d')
        yesterday = (NOW - timedelta(days=1)).strftime('%Y-%m-%d')
        r = tiers([item(1, actions=[{'kind': 'dismiss', 'data': {}}]),
                   item(2, actions=[{'kind': 'snooze', 'data': {'until': tomorrow}}]),
                   item(3, open_mr_recent=True), item(4, label_state='in_progress'),
                   item(5, state='closed'),
                   item(6, actions=[{'kind': 'snooze', 'data': {'until': yesterday}}])])
        self.assertEqual(ids(r['ready']), [6])
        self.assertEqual(sum(len(v) for v in r.values()), 1)

    def test_stale_others_importance(self):
        self.assertEqual(sum(len(v) for v in tiers([item(1, pool='stale_others')]).values()), 0)
        self.assertEqual(ids(tiers([item(1, pool='stale_others', j_importance='high')])['stale_others']), [1])
        self.assertEqual(sum(len(v) for v in tiers([item(2, pool='other')]).values()), 0)

    def test_unanswered_question_to_clarify(self):
        r = tiers([item(1, unanswered_question=True), item(2, label_state='clarify'),
                   item(3, j_readiness='needs-clarification'), item(4, j_readiness='blocked'),
                   item(5, j_readiness='small-questions')])
        self.assertEqual(sorted(ids(r['clarify'])), [1, 2, 3, 4])
        self.assertEqual(ids(r['ready']), [5])

    def test_stable_within_bucket(self):
        items = [item(1, weight=80, updated_at=ts(40)), item(2, weight=60, updated_at=ts(2), j_size='S'),
                 item(3, weight=70, updated_at=ts(12))]
        a = tiers(items)['ready']
        b = tiers(items, now=NOW + timedelta(hours=20))['ready']
        self.assertEqual([(r['iid'], r['score']) for r in a], [(r['iid'], r['score']) for r in b])

    def test_reasons_present(self):
        r = tiers([item(1, weight=95, release='1.4.0', labels=['release::1.4.0'], lead_author=True,
                        author='lead1', assigned_to_me=True, updated_at=ts(1), j_size='S')])['ready'][0]
        text = ' | '.join(r['reasons'])
        for part in ('weight 95', 'current release 1.4.0', 'filed by lead1', 'active this week', 'small',
                     'assigned to you'):
            self.assertIn(part, text)

    def test_effort_weight_ignored(self):
        cfg = dict(CFG, weight_means='effort')
        r = tiers([item(1, weight=10), item(2, weight=100)], cfg)
        self.assertEqual(r['ready'][0]['score'], r['ready'][1]['score'])

    def test_moved_reason_new_comment(self):
        items = [item(1, weight=90), item(2, weight=80), item(5, weight=10)]
        snap = rank.snapshot(tiers(items))
        items[2]['facts']['weight'] = 100
        items[2]['facts']['content_hash'] = 'changed'
        cur = tiers(items)
        moved = rank.moved(snap, cur, CFG)
        self.assertIn(5, moved)
        self.assertIn('changed', moved[5])

    def test_moved_entering_top(self):
        snap = rank.snapshot(tiers([item(1, weight=90)]))
        cur = tiers([item(1, weight=90), item(2, weight=95)])
        moved = rank.moved(snap, cur, CFG)
        self.assertIn(2, moved)
        self.assertIn(1, moved)

    def test_why_tiers_then_scores(self):
        r = tiers([item(1, weight=90), item(2, weight=50),
                   item(3, created_at=ts(5), j_type='fix', j_data_loss_risk='likely')])
        by = {x['iid']: x for v in r.values() for x in v}
        w = rank.why(by[1], by[2])
        self.assertIn('weight 90', w)
        self.assertIn('weight 50', w)
        self.assertIn('data_loss', rank.why(by[3], by[1]))


if __name__ == '__main__':
    unittest.main()


class BlockedDataLossTest(unittest.TestCase):
    def test_blocked_data_loss_goes_to_clarify(self):
        r = tiers([item(1, created_at=ts(10), j_type='fix', j_data_loss_risk='likely', j_readiness='blocked',
                        j_open_questions=['waiting on vendor fix'])])
        self.assertEqual(r['data_loss'], [])
        self.assertEqual(ids(r['clarify']), [1])
        self.assertIn('likely data loss', ' '.join(r['clarify'][0]['reasons']))
