import type { JSX } from 'react'
import type { StatusMeter } from '@shared/domain/statusBar'
import { DAY_MS } from '@shared/time'
import { useMinuteClock } from '../../state/minuteClock'
import type { StatusBarTier } from '../../state/statusBarSize'

/**
 * How much of an agent's limits the bar has room for, by its height:
 * - `line`: agents side by side; every percent, and one reset;
 * - `rows`: agents under each other; a reset for each limit, as a time today or a day;
 * - `tall`: the day and the time;
 * - `tallest`: and whose limits they are.
 */
export type MeterView = 'line' | 'rows' | 'tall' | 'tallest'

export function meterViewOf(tier: StatusBarTier, largeText: boolean): MeterView {
  if (tier === 'compact') return 'line'
  if (tier === 'comfortable') return 'rows'
  return largeText ? 'tallest' : 'tall'
}

/** "11:40 am" within a day; further off "wed", or "wed 7:29 pm" where there is room; past a week, the date. */
function resetText(at: number, now: number, withTime: boolean): string {
  const time = { hour: 'numeric', minute: '2-digit', hour12: true } as const
  const away = at - now
  const parts = away < DAY_MS ? time : away <= 7 * DAY_MS ? { weekday: 'short' as const, ...(withTime ? time : {}) } : { day: 'numeric' as const, month: 'short' as const }
  return new Date(at).toLocaleString([], parts).replace(',', '').toLowerCase()
}

const mostUsed = (meters: StatusMeter[]): StatusMeter | undefined => [...meters].sort((a, b) => b.percent - a.percent)[0]

/** The one reset a line has room for: of the limit that warns, else the next to come. */
function resetToShow(meters: StatusMeter[]): StatusMeter | undefined {
  const known = meters.filter((m) => m.resetsAt !== undefined)
  return mostUsed(known.filter((m) => m.tone !== 'normal')) ?? known.sort((a, b) => (a.resetsAt ?? 0) - (b.resetsAt ?? 0))[0]
}

interface Props {
  meters: StatusMeter[]
  view: MeterView
  /** A narrow bar: only the tightest limit. */
  short: boolean
  columns: readonly string[] | undefined
  owner: string | undefined
}

/** An agent's limits: each its name, its percent and when it resets. The button's label says them in full. */
export function Meters({ meters, view, short, columns, owner }: Props): JSX.Element {
  const worst = mostUsed(meters)
  const drawn = short && worst !== undefined ? [worst] : meters
  const one = resetToShow(drawn)
  const now = useMinuteClock()
  const resetOf = (m: StatusMeter): string => {
    if (m.resetsAt === undefined || (view === 'line' && (short || m !== one))) return ''
    return resetText(m.resetsAt, now, view !== 'rows')
  }
  /** Where a stacked row puts a part of limit `m`: the badge and the name come first, then three parts a limit. */
  const place = (m: StatusMeter, part: number) => (columns === undefined ? undefined : { gridColumn: 3 + (short ? 0 : columns.indexOf(m.label)) * 3 + part })
  return (
    <>
      {view === 'tallest' && !short && owner !== undefined && <span className="status-item-account">{owner}</span>}
      {drawn.map((m) => {
        const reset = resetOf(m)
        return (
          <span key={m.label} className="status-meter" data-tone={m.tone}>
            <span className="status-meter-label" style={place(m, 0)}>{m.label}</span>{' '}
            <span className="status-meter-used" style={place(m, 1)}>{m.percent}%</span>{' '}
            {reset !== '' && <span className="status-meter-reset" style={place(m, 2)}>{reset}</span>}
          </span>
        )
      })}
    </>
  )
}
