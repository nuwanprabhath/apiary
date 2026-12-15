"""tka command line. JSON out unless a command says markdown."""

import argparse
import json
import sys
from datetime import datetime, timezone

from tka import __version__, judge, numbering, retention, updates
from tka.config import load_config, state_dir
from tka.due import due
from tka.gitlab import GitLab
from tka.rank import TIERS
from tka.store import Busy, Store

CRON = '5 * * * *'


def now_utc():
    return datetime.now(timezone.utc)


def out(obj):
    print(json.dumps(obj, indent=1, sort_keys=True, default=str))


class Ctx:
    def __init__(self):
        self.cfg = load_config()
        self.store = Store(state_dir() / 'tka.db')
        self._gl = None

    def me(self):
        return self.cfg.get('username') or self.store.meta_get('me') or ''

    @property
    def gl(self):
        if self._gl is None:
            self._gl = GitLab(self.cfg['gitlab_host'], self.cfg['project'])
        return self._gl


def cmd_poll(args):
    c = Ctx()
    if args.force:
        out({'due': ['sweep', 'assigned_check'], 'quiet': False, 'reason': 'forced'})
        return 0
    out(with_judging(due(now_utc().astimezone(), c.store.meta_get('last_sweep'), c.store.meta_get('last_assigned_check'), c.cfg),
                     c.store, c.cfg))
    return 0


def with_judging(res, store, cfg):
    """A poll with no sync due is still not quiet while tickets wait to be judged and the budget has
    room: a cycle run by hand, or after the budget was raised, judges them instead of stopping."""
    if not res['quiet'] or not store.meta_get('last_sweep') or judge.budget_left(store, 'judge', cfg) == 0:
        return res
    waiting = len(judge.select(store, 'judge', 10 ** 6, cfg))
    if not waiting:
        return res
    return {**res, 'quiet': False, 'judge': True, 'reason': f"{res['reason']}; {waiting} tickets wait to be judged"}


def cmd_schedule(args):
    print(CRON)
    return 0


def cmd_sync(args):
    from tka import sync
    c = Ctx()
    res = sync.run_sync('assigned' if args.kind == 'assigned' else 'sweep', c.store, c.gl, c.cfg, now_utc())
    out(res)
    return 0 if res.get('ok') else 1


def cmd_judge_batch(args):
    c = Ctx()
    if args.stage == updates.STAGE:
        out(updates.build_batch(c.store, c.cfg, c.me()))
    else:
        out(judge.build_batch(c.store, args.stage, c.cfg))
    return 0


def cmd_record(args):
    c = Ctx()
    if args.stage == updates.STAGE:
        out(updates.record(c.store, args.batch_id))
    else:
        out(judge.record(c.store, args.stage, args.batch_id, c.cfg))
    return 0


def cmd_prune(args):
    c = Ctx()
    days = args.older_than_days if args.older_than_days is not None else c.cfg['retention_days']
    try:
        with c.store.lock():
            out(retention.prune(c.store, days, now_utc()))
    except Busy:
        out({'removed': 0, 'busy': True})
    return 0


def cmd_export(args):
    print(json.dumps(retention.export(Store(state_dir() / 'tka.db')), indent=1, default=str))
    return 0


def cmd_data(args):
    out(retention.summary(Store(state_dir() / 'tka.db')))
    return 0


def cmd_erase(args):
    if not args.yes:
        print('This deletes every ticket, comment and judgment tka keeps. Run `tka erase --yes` to do it.', file=sys.stderr)
        return 2
    if not retention.erase(state_dir()):
        print('A Scout cycle is reading tickets right now; nothing was erased. Try again when it finishes.')
        return 1
    print("Erased everything Scout kept: its tickets, comments, judgments and highlights. The next cycle starts afresh.")
    return 0


def cmd_highlights(args):
    c = Ctx()
    if args.pending:
        out(updates.pending(c.store))
    else:
        print(numbering.numbered(c.store, updates.render(c.store)))
    return 0


def cmd_seen(args):
    c = Ctx()
    if not args.all and not args.iid:
        print('Name the tickets (tka seen 12 15) or pass --all.', file=sys.stderr)
        return 2
    n = updates.seen(c.store, None if args.all else set(args.iid))
    on = '' if args.all else ' on ' + ', '.join(f'#{i}' for i in args.iid)
    print(f"Cleared {n} highlighted comment{'' if n == 1 else 's'}{on}." if n else f'Nothing was highlighted{on}.')
    return 0


def cmd_update(args):
    from tka import report
    c = Ctx()
    print(numbering.numbered(c.store, report.render_update(c.store, c.cfg, now_utc(), baseline=args.baseline)))
    return 0


def cmd_note(args):
    from tka import report
    if args.clear:
        report.clear_note(Ctx().store, args.iid)
        print(f'Cleared the note on #{args.iid}.')
        return 0
    text = ' '.join(args.text).strip()
    if not text:
        print('Give the note text, or --clear.', file=sys.stderr)
        return 2
    if len(text) > report.NOTE_MAX:
        print(f'A note is at most {report.NOTE_MAX} characters; this one is {len(text)}.', file=sys.stderr)
        return 2
    report.note(Ctx().store, args.iid, text)
    print(f'Saved the note on #{args.iid}.')
    return 0


def cmd_backlog(args):
    from tka import report
    report.backlog(Ctx().store, args.iid)
    print(f'#{args.iid} is in your backlog and stays out of the picks.')
    return 0


def cmd_unbacklog(args):
    from tka import report
    report.unbacklog(Ctx().store, args.iid)
    print(f'#{args.iid} is out of your backlog.')
    return 0


def cmd_list(args):
    from tka import report
    c = Ctx()
    if args.json:
        data = report.list_data(c.store, c.cfg, now_utc(), type_=args.type, pool=args.pool, size=args.size,
                                tier=args.tier, limit=args.limit)
        print(json.dumps(data, indent=1))
        return 0
    print(numbering.numbered(c.store, report.render_list(c.store, c.cfg, now_utc(), type_=args.type, pool=args.pool,
                                                         size=args.size, tier=args.tier or 'ready', limit=args.limit)))
    return 0


def cmd_show(args):
    from tka import report
    c = Ctx()
    print(report.render_show(c.store, c.cfg, now_utc(), args.iid))
    return 0


def cmd_why(args):
    from tka import report
    c = Ctx()
    print(report.render_why(c.store, c.cfg, now_utc(), args.a, args.b))
    return 0


def _action(fn):
    def run(args):
        from tka import report
        c = Ctx()
        res = fn(report, c, args)
        ticket = {'ticket': args.iid} if getattr(args, 'iid', None) is not None else {}
        if isinstance(res, int):  # link-wip: how many refs matched
            out({'ok': res > 0, 'matched': res, **ticket})
        else:
            out({'ok': True, **ticket})
        return 0
    return run


def build_parser():
    p = argparse.ArgumentParser(prog='tka', description='Read-only GitLab ticket desk.')
    p.add_argument('--version', action='version', version=f'tka {__version__}')
    sub = p.add_subparsers(dest='cmd')

    s = sub.add_parser('poll', help='what is due now (JSON)')
    s.add_argument('--force', action='store_true', help='report everything as due')
    s.set_defaults(func=cmd_poll)

    s = sub.add_parser('schedule', help='print the cron line for the loop')
    s.set_defaults(func=cmd_schedule)

    s = sub.add_parser('sync', help='fetch from GitLab and git')
    s.add_argument('kind', choices=['assigned', 'sweep'])
    s.set_defaults(func=cmd_sync)

    s = sub.add_parser('judge-batch', help='prepare the next batch for a subagent (JSON)')
    s.add_argument('--stage', choices=['judge', 'check', updates.STAGE], default='judge')
    s.set_defaults(func=cmd_judge_batch)

    s = sub.add_parser('record', help="store a subagent's verdicts for a batch")
    s.add_argument('--stage', choices=['judge', 'check', updates.STAGE], default='judge')
    s.add_argument('batch_id')
    s.set_defaults(func=cmd_record)

    s = sub.add_parser('update', help='the digest of what changed (markdown)')
    s.add_argument('--baseline', action='store_true', help='mark everything read and show picks and counts')
    s.set_defaults(func=cmd_update)

    s = sub.add_parser('highlights', help='new comments worth your attention (markdown)')
    s.add_argument('--pending', action='store_true', help='the count, summary and tickets as JSON')
    s.set_defaults(func=cmd_highlights)

    s = sub.add_parser('seen', help="clear tickets' highlighted updates (prints a sentence)")
    s.add_argument('iid', nargs='*', help='ticket numbers, or list numbers like 2.2')
    s.add_argument('--all', action='store_true', help='clear every highlighted update')
    s.set_defaults(func=cmd_seen)

    s = sub.add_parser('prune', help='remove what is older than the retention (JSON)')
    s.add_argument('--older-than-days', type=int, help='default: retention_days from the config')
    s.set_defaults(func=cmd_prune)

    s = sub.add_parser('export', help='everything tka keeps, as JSON')
    s.set_defaults(func=cmd_export)

    s = sub.add_parser('data', help='how much tka keeps (JSON)')
    s.set_defaults(func=cmd_data)

    s = sub.add_parser('erase', help='delete everything tka keeps (needs --yes)')
    s.add_argument('--yes', action='store_true')
    s.set_defaults(func=cmd_erase)

    s = sub.add_parser('list', help='a ranked list (markdown)')
    s.add_argument('--type', choices=['fix', 'feature', 'ci-testing', 'refactor', 'docs', 'investigation', 'other'])
    s.add_argument('--pool', choices=['assigned', 'unassigned', 'stale_others', 'other'])
    s.add_argument('--size', choices=['S', 'M', 'L'])
    s.add_argument('--tier', default=None, choices=list(TIERS), help='default: ready (with --json: every digest section)')
    s.add_argument('--limit', type=int, default=20)
    s.add_argument('--json', action='store_true', help='the list as JSON, with notes and backlogged tickets')
    s.set_defaults(func=cmd_list)

    s = sub.add_parser('note', help='keep a note on a ticket, or clear it')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.add_argument('text', nargs='*')
    s.add_argument('--clear', action='store_true')
    s.set_defaults(func=cmd_note)

    s = sub.add_parser('backlog', help='keep a ticket out of the picks until you unbacklog it')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=cmd_backlog)

    s = sub.add_parser('unbacklog', help='undo backlog')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=cmd_unbacklog)

    s = sub.add_parser('show', help='everything known about one ticket (markdown)')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=cmd_show)

    s = sub.add_parser('why', help='why one ticket ranks above another (markdown)')
    s.add_argument('a', help='a ticket number, or a list number like 2.2')
    s.add_argument('b', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=cmd_why)

    s = sub.add_parser('dismiss', help='hide a ticket until it changes')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.add_argument('reason', nargs='*')
    s.set_defaults(func=_action(lambda r, c, a: r.dismiss(c.store, a.iid, ' '.join(a.reason))))

    s = sub.add_parser('undismiss', help='undo dismiss')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=_action(lambda r, c, a: r.undismiss(c.store, a.iid)))

    s = sub.add_parser('snooze', help='hide a ticket for some days')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.add_argument('--days', type=int, required=True)
    s.set_defaults(func=_action(lambda r, c, a: r.snooze(c.store, a.iid, a.days, now_utc())))

    s = sub.add_parser('link-wip', help='tie an unlinked branch to a ticket')
    s.add_argument('ref')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=_action(lambda r, c, a: r.link_wip(c.store, a.ref, a.iid)))

    s = sub.add_parser('rejudge', help='forget the judgment for a ticket so it is judged again')
    s.add_argument('iid', help='a ticket number, or a list number like 2.2')
    s.set_defaults(func=_action(lambda r, c, a: judge.rejudge(c.store, a.iid)))
    return p


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, 'func', None):
        parser.print_help()
        return 0
    try:
        _resolve_tickets(args)
    except ValueError as e:
        print(str(e), file=sys.stderr)
        return 2
    return args.func(args) or 0


def _resolve_tickets(args):
    """Turns each ticket argument (`2767`, `#2767`, or `2.2` from the last numbered list) into a number."""
    names = [n for n in ('iid', 'a', 'b') if getattr(args, n, None) is not None]
    if not names:
        return
    store = Store(state_dir() / 'tka.db') if any('.' in str(v) for n in names for v in _values(getattr(args, n))) else None
    for n in names:
        v = getattr(args, n)
        setattr(args, n, [numbering.ticket(store, x) for x in v] if isinstance(v, list) else numbering.ticket(store, v))


def _values(v):
    return v if isinstance(v, list) else [v]


if __name__ == '__main__':
    sys.exit(main())
