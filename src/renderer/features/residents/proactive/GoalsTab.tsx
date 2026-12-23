import { type JSX, useState } from 'react'
import type { Goal, ProactiveState } from '@shared/domain/proactive'
import { goalAction } from '../../../state/proactiveCommands'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'

function GoalCard({ goal }: { goal: Goal }): JSX.Element {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(goal.title)
  return (
    <article className="proactive-offer" data-waiting={goal.status === 'inferred'} data-status={goal.status} data-testid={`goal-${goal.id}`}>
      <header className="proactive-offer-summary">{goal.title}</header>
      <p className="proactive-offer-state">
        {goal.status === 'inferred' ? 'Regent thinks this is a goal of yours' : 'Confirmed'}
        {goal.deadline !== undefined && ` · due ${new Date(goal.deadline).toLocaleDateString()}`}
      </p>
      {editing
        ? (
          <input
            ref={focusAskedFor}
            className="proactive-input"
            aria-label="Goal title"
            value={title}
            onChange={(e) => { setTitle(e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && title.trim() !== '') { setEditing(false); goalAction(goal.id, { kind: 'edit', title: title.trim(), deadline: goal.deadline ?? null }) }
              else if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); setTitle(goal.title) }
            }}
          />
        )
        : (
          <div className="proactive-actions">
            {goal.status === 'inferred'
              ? <button type="button" className="btn small primary" onClick={() => { goalAction(goal.id, { kind: 'confirm' }) }}>Confirm</button>
              : <button type="button" className="btn small" onClick={() => { goalAction(goal.id, { kind: 'done' }) }}>Done</button>}
            <button type="button" className="btn small quiet" onClick={() => { setEditing(true) }}>Edit</button>
            <button type="button" className="btn small quiet" onClick={() => { goalAction(goal.id, { kind: 'dismiss' }) }}>Dismiss</button>
          </div>
        )}
    </article>
  )
}

/** The goals still open: the ones Regent inferred (awaiting a confirm) first, then the confirmed ones. */
export function GoalsTab({ state }: { state: ProactiveState | null }): JSX.Element {
  if (state === null) return <p className="proactive-empty">Loading…</p>
  const open = state.goals.filter((g) => g.status === 'inferred' || g.status === 'confirmed')
    .sort((a, b) => Number(b.status === 'inferred') - Number(a.status === 'inferred') || b.createdAt - a.createdAt)
  if (open.length === 0) return <p className="proactive-empty">No goals yet. Regent suggests one when it sees you working toward something.</p>
  return <div className="proactive-list" data-testid="goals-tab">{open.map((g) => <GoalCard key={g.id} goal={g} />)}</div>
}
