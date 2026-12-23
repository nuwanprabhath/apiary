import { type JSX, useState } from 'react'
import type { Routine } from '@shared/domain/proactive'
import { runRoutineNow, saveProactive } from '../../../../state/proactiveCommands'
import { SettingRow } from '../../../../ui/SettingRows'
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
    <section className="settings-card" data-testid={`proactive-routine-${id}`}>
      <SettingRow
        label={routine.name}
        control={(
          <>
            <button className="btn small" data-testid={`proactive-routine-run-${id}`} onClick={() => { runRoutineNow(id) }}>Run now</button>
            <Switch checked={routine.enabled} label={`Enable ${routine.name}`} testId={`proactive-routine-enabled-${id}`} onChange={(enabled) => { save({ enabled }) }} />
          </>
        )}
      />
      <SettingRow
        label="Days"
        control={<DayToggles days={routine.days} testId={(d) => `proactive-routine-day-${id}-${String(d)}`} onChange={(days) => { save({ days }) }} />}
      />
      <SettingRow
        label="Time"
        control={(
          <>
            <TimeSelect label="Starts" value={routine.time} testId={`proactive-routine-time-${id}`} onChange={(time) => { save({ time }) }} />
            {routine.deliverBy !== undefined && (
              <TimeSelect label="Deliver by" value={routine.deliverBy} testId={`proactive-routine-deliver-${id}`} onChange={(deliverBy) => { save({ deliverBy }) }} />
            )}
          </>
        )}
      />
      <SettingRow label="Instructions"><Instructions routine={routine} save={save} /></SettingRow>
      <CheckboxSetting
        testId={`proactive-routine-investigate-${id}`}
        label="May start investigation sessions"
        help="Read-only sessions in a worktree to find a root cause."
        checked={routine.allowsInvestigate}
        onChange={(allowsInvestigate) => { save({ allowsInvestigate }) }}
      />
    </section>
  )
}

/** Each edit saves at once, instructions when the box loses focus. */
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
