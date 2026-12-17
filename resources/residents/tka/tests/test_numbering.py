import tempfile
import unittest
from pathlib import Path

from tka import numbering
from tka.store import Store

LISTING = """Judging ran two batches.

## Top picks
1. [#2598](https://g/2598) Cover growth form (assigned, fix, S)
   weight 75; active this month
2. [#2641](https://g/2641) Voucher picker
## Data-loss bugs
- [#2767](https://g/2767) Point intercept edit table
   likely data loss: dead stuck true
- #3188 Tablet hard-resets
- … 2 more: `tka list --tier data_loss`
## Dropped work
- Unlinked branches (say `tka link-wip <branch> <ticket>`):
   - refs/heads/fix-plot (2026-09-14): fix(webapp) for #2001
"""


class NumberingTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = Store(Path(self.tmp.name) / 'tka.db')

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def test_sections_and_items_are_numbered_and_bullets_are_gone(self):
        text, refs = numbering.number(LISTING)
        lines = text.split('\n')
        self.assertIn('## 1. Top picks', lines)
        self.assertIn('## 2. Data-loss bugs', lines)
        self.assertIn('**1.1** [#2598](https://g/2598) Cover growth form (assigned, fix, S)', lines)
        self.assertIn('weight 75; active this month', lines)
        self.assertIn('**2.2** #3188 Tablet hard-resets', lines)
        self.assertIn('… 2 more: `tka list --tier data_loss`', lines)
        self.assertIn('**3.1.1** refs/heads/fix-plot (2026-09-14): fix(webapp) for #2001', lines)
        self.assertFalse([l for l in lines if l.lstrip().startswith('- ')])
        self.assertEqual(refs, {'1.1': 2598, '1.2': 2641, '2.1': 2767, '2.2': 3188, '3.1.1': 2001})

    def test_a_list_number_means_the_ticket_in_the_list_shown_last(self):
        numbering.numbered(self.store, LISTING)
        self.assertEqual(numbering.ticket(self.store, '2.1'), 2767)
        numbering.numbered(self.store, '## For you\n- #42 a question for you')
        self.assertEqual(numbering.ticket(self.store, '1.1'), 42)
        with self.assertRaisesRegex(ValueError, 'not an item in the last list'):
            numbering.ticket(self.store, '2.1')

    def test_an_item_without_a_ticket_cannot_be_actioned_by_number(self):
        numbering.numbered(self.store, LISTING)
        with self.assertRaisesRegex(ValueError, 'give the ticket number'):
            numbering.ticket(self.store, '3.1')

    def test_plain_ticket_numbers_still_work(self):
        self.assertEqual(numbering.ticket(None, '#2767'), 2767)
        self.assertEqual(numbering.ticket(None, 2767), 2767)
        with self.assertRaises(ValueError):
            numbering.ticket(None, 'abc')


class TicketLineTest(unittest.TestCase):
    def row(self, evidence):
        from tka import report
        facts = {'iid': 2534, 'title': 'Queue once', 'web_url': 'https://g/2534', 'pool': 'assigned'}
        r = {'facts': facts, 'judgment': {'type': 'fix', 'size': 'M'},
             'reasons': ['code check: ' + evidence, 'weight 95', 'assigned to you'], 'actions': []}
        return report._line(r)

    def test_a_ticket_is_title_chips_and_a_short_quote(self):
        lines = self.row('x' * 400)
        self.assertEqual(lines[0], '- [#2534](https://g/2534) **Queue once**')
        self.assertEqual(lines[1], '   `fix` `M` `assigned to you` · weight 95')
        self.assertTrue(lines[2].startswith('   > code check: xxx'))
        self.assertTrue(lines[2].endswith('… (`tka show 2534`)'))
        self.assertLess(len(lines[2]), 200)
        self.assertEqual(lines[-1], '')

    def test_a_pool_chip_reads_as_words(self):
        from tka import report
        r = {'facts': {'iid': 7, 'title': 'T', 'web_url': 'https://g/7', 'pool': 'stale_others'},
             'judgment': {'type': 'fix', 'size': 'S'}, 'reasons': ['weight 40'], 'actions': []}
        self.assertEqual(report._line(r)[1], '   `others, stale` `fix` `S` · weight 40')

    def test_numbering_keeps_the_ref_and_unindents_the_quote(self):
        text, refs = numbering.number('## Probably fixed\n' + '\n'.join(self.row('found it')))
        lines = text.split('\n')
        self.assertIn('**1.1** [#2534](https://g/2534) **Queue once**', lines)
        self.assertIn('> code check: found it (`tka show 2534`)', lines)
        self.assertEqual(refs, {'1.1': 2534})
