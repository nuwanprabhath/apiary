import { type JSX, useState } from 'react'
import type { Routine } from '@shared/domain/proactive'
import { runRoutineNow, saveProactive } from '../../../../state/proactiveCommands'
import { Switch } from '../../../../ui/Switch'
import { CheckboxSetting } from '../../fields/CheckboxSetting'
import { DayToggles, TimeSelect } from '../../fields/ScheduleControls'

function Instructions({ routine, save }: { routine: Routine; save: (patch: Partial<Routine>) => void }): JSX.Element {
  const [text, setText] = useState(routine.instructions)
  return (
    <textarea
      className="search proactive-instructions"
      aria-label={`${routine.name}: instructions`}
      data-testid={`proactive-routine-instructions-${routine.id}`}
      rows={6}
      maxLength={8000}
      value={text}
      onChange={(e) => { setText(e.target.value) }}
      onBlur={() => { if (text !== routine.instructions) save({ instructions: text }) }}
    />
  )
}

function RoutineCard({ routine, save }: { routine: Routine; save: (patch: Partial<Routine>) => void }): JSX.Element {
  const id = routine.id
  return (
    <section className="resident-card" data-testid={`proactive-routine-${id}`}>
      <div className="resident-field resident-enabled">
        <strong>{routine.name}</strong>
        <Switch checked={routine.enabled} label={`Enable ${routine.name}`} testId={`proactive-routine-enabled-${id}`} onChange={(enabled) => { save({ enabled }) }} />
      </div>
      <div className="resident-field">
        <strong>Days</strong>
        <DayToggles days={routine.days} testId={(d) => `proactive-routine-day-${id}-${String(d)}`} onChange={(days) => { save({ days }) }} />
      </div>
      <div className="resident-hours">
        <TimeSelect label="Starts" value={routine.time} testId={`proactive-routine-time-${id}`} onChange={(time) => { save({ time }) }} />
        {routine.deliverBy !== undefined && (
          <TimeSelect label="Deliver by" value={routine.deliverBy} testId={`proactive-routine-deliver-${id}`} onChange={(deliverBy) => { save({ deliverBy }) }} />
        )}
      </div>
      <div className="resident-field">
        <strong>Instructions</strong>
        <Instructions routine={routine} save={save} />
      </div>
      <CheckboxSetting
        testId={`proactive-routine-investigate-${id}`}
        label="May start investigation sessions"
        help="Read-only sessions in a worktree to find a root cause."
        checked={routine.allowsInvestigate}
        onChange={(allowsInvestigate) => { save({ allowsInvestigate }) }}
      />
      <div className="resident-actions">
        <button className="btn small" data-testid={`proactive-routine-run-${id}`} onClick={() => { runRoutineNow(id) }}>Run now</button>
      </div>
    </section>
  )
}

/** The routines Regent runs on a schedule; each edit saves at once, instructions when the box loses focus. */
export function RoutinesEditor({ routines }: { routines: readonly Routine[] }): JSX.Element {
  const saveOne = (id: string) => (patch: Partial<Routine>): void => {
    saveProactive((s) => ({ routines: s.routines.map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
  }
  return (
    <div className="proactive-routines" data-testid="proactive-routines">
      {routines.map((r) => <RoutineCard key={r.id} routine={r} save={saveOne(r.id)} />)}
    </div>
  )
}
