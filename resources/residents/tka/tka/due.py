"""What a cycle should do now. Pure."""

from datetime import timedelta

from tka.signals import parse_ts


def _hhmm(s):
    h, m = s.split(':')
    return int(h), int(m)


def in_active_hours(now_local, active):
    if not active:
        return True
    if now_local.weekday() not in active['days']:
        return False
    cur = (now_local.hour, now_local.minute)
    return _hhmm(active['start']) <= cur < _hhmm(active['end'])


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
        if last is None or now_local - last >= timedelta(hours=cfg['assigned_check_hours']):
            out.append('assigned_check')
            why.append('assigned tickets not checked yet' if last is None
                       else f"assigned check {cfg['assigned_check_hours']}h old")
    elif not out:
        why.append('outside active hours')
    if not out and not why:
        why.append('nothing due')
    return {'due': out, 'quiet': not out, 'reason': '; '.join(why)}
