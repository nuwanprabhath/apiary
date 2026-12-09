"""What a cycle should do now. Pure."""

from datetime import timedelta

from tka.signals import parse_ts


def _hhmm(s):
    h, m = s.split(':')
    return int(h), int(m)


def in_active_hours(now_local, active):
    """An end at or before the start crosses midnight; the window belongs to the day it starts on,
    as Apiary's `isOnDuty`."""
    if not active:
        return True
    start, end = _hhmm(active['start']), _hhmm(active['end'])
    cur, today = (now_local.hour, now_local.minute), now_local.weekday()
    if end > start:
        return today in active['days'] and start <= cur < end
    return (today in active['days'] and cur >= start) or ((today + 6) % 7 in active['days'] and cur < end)


# A cycle's timer can fire a moment before a full period has passed since the last sync started;
# without slack, an hourly check then waited for the next cycle and ran every 2 hours.
CHECK_SLACK = timedelta(minutes=5)


def due(now_local, last_sweep, last_assigned, cfg):
    out, why = [], []
    today = now_local.date().isoformat()
    if last_sweep is None:
        out.append('sweep')
        why.append('never swept')
    elif last_sweep.get('local_date') != today and (now_local.hour, now_local.minute) >= _hhmm(cfg['sweep_at']):
        out.append('sweep')
        why.append(f"last sweep {last_sweep.get('local_date')}")
    if in_active_hours(now_local, cfg['active_hours']):
        last = parse_ts(last_assigned['at']) if last_assigned else None
        if last is None or now_local - last >= timedelta(hours=cfg['assigned_check_hours']) - CHECK_SLACK:
            out.append('assigned_check')
            why.append('assigned tickets not checked yet' if last is None
                       else f"assigned check {cfg['assigned_check_hours']}h old")
    elif not out:
        why.append('outside active hours')
    if not out and not why:
        why.append('nothing due')
    return {'due': out, 'quiet': not out, 'reason': '; '.join(why)}
