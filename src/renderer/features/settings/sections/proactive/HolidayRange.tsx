import { type JSX, useState } from 'react'
import { awayDay, isAwayRange, type AwayRange } from '@shared/settings/proactiveSettings'
import { SettingRow } from '../../../../ui/SettingRows'
import { saveProactive } from '../../../../state/proactiveCommands'

/** "Away from … to …": a holiday every day and hour of which Regent treats as away. */
export function HolidayRange({ away }: { away: AwayRange | null }): JSX.Element {
  const [from, setFrom] = useState(away?.from ?? '')
  const [to, setTo] = useState(away?.to ?? '')
  const [error, setError] = useState<string | null>(null)

  const change = (nextFrom: string, nextTo: string): void => {
    setFrom(nextFrom)
    setTo(nextTo)
    if (nextFrom === '' || nextTo === '') { setError(null); return }
    if (nextTo < nextFrom) { setError('The end date is before the start date.'); return }
    const range = { from: nextFrom, to: nextTo }
    if (!isAwayRange(range)) { setError('A holiday can be at most 366 days.'); return }
    setError(null)
    saveProactive({ away: range })
  }
  const clear = (): void => {
    setFrom('')
    setTo('')
    setError(null)
    saveProactive({ away: null })
  }

  return (
    <SettingRow
      testId="proactive-holiday" label="Holiday" help="Every day and hour in the range counts as away, weekends too."
    >
      <div className="settings-inline">
        <label className="resident-hour">
          <span className="settings-unit">Away from</span>
          <input className="theme-model" type="date" data-testid="proactive-away-from" value={from} onChange={(e) => { change(e.target.value, to) }} />
        </label>
        <label className="resident-hour">
          <span className="settings-unit">to</span>
          <input className="theme-model" type="date" data-testid="proactive-away-to" value={to} onChange={(e) => { change(from, e.target.value) }} />
        </label>
        <button type="button" className="btn small" data-testid="proactive-away-clear" disabled={from === '' && to === '' && away === null} onClick={clear}>Clear</button>
      </div>
      {error !== null && <span className="settings-help remote-pairing-error" role="alert" data-testid="proactive-away-error">{error}</span>}
      {error === null && away !== null && (
        <span className="settings-help" data-testid="proactive-away-summary">{`Away ${awayDay(away.from)} – ${awayDay(away.to)}`}</span>
      )}
    </SettingRow>
  )
}
