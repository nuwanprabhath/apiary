import type { JSX } from 'react'

const WEEK = [['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6], ['Sun', 0]] as const
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}`)

/** Seven day buttons, Monday first; `days` use 0 = Sunday. `testId` names each day's button. */
export function DayToggles(
  { days, onChange, testId, disabled }: { days: number[]; onChange: (days: number[]) => void; testId: (day: number) => string; disabled?: boolean },
): JSX.Element {
  return (
    <div className="resident-days">
      {WEEK.map(([label, day]) => {
        const on = days.includes(day)
        return (
          <button
            key={day}
            type="button"
            className="view-toggle-segment resident-day"
            data-testid={testId(day)}
            data-active={on}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => { onChange(on ? days.filter((d) => d !== day) : [...days, day]) }}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** A half-hour "HH:MM" picker; a stored time that is not on the half hour stays selectable. */
export function TimeSelect(
  { label, name, value, onChange, testId, disabled }: { label: string; /** Its accessible name, where the label alone ("to") does not say which time. */ name?: string; value: string; onChange: (value: string) => void; testId: string; disabled?: boolean },
): JSX.Element {
  return (
    <label className="resident-hour">
      <span className="settings-unit">{label}</span>
      <select className="theme-model" data-testid={testId} aria-label={name} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value) }}>
        {HALF_HOURS.map((h) => <option key={h} value={h}>{h}</option>)}
        {!HALF_HOURS.includes(value) && <option value={value}>{value}</option>}
      </select>
    </label>
  )
}
