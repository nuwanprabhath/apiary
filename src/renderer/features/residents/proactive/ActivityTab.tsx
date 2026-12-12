import { type JSX, useState } from 'react'
import type { ActivityEntry, ProactiveState } from '@shared/domain/proactive'
import { formatMessageTime } from '@shared/time'
import { undoActivity } from '../../../state/proactiveCommands'
import { describeError } from '../../../ui/errors'

const KIND_LABEL: Record<ActivityEntry['kind'], string> = {
  autonomous: 'Did on its own', shadow: 'Would have done', superseded: 'Superseded', report: 'Report', missedRoutine: 'Missed routine',
}

function Entry({ entry }: { entry: ActivityEntry }): JSX.Element {
  const [said, setSaid] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const undo = (): void => {
    setFailed(null)
    undoActivity(entry.id).then(setSaid, (e: unknown) => { setFailed(describeError(e).message) })
  }
  return (
    <article className="proactive-offer proactive-entry" data-kind={entry.kind} data-testid={`activity-${entry.id}`}>
      <header className="proactive-entry-head">
        <span className="proactive-entry-kind">{KIND_LABEL[entry.kind]}</span>
        <time className="proactive-entry-time" dateTime={new Date(entry.at).toISOString()}>{formatMessageTime(entry.at)}</time>
      </header>
      <p className="proactive-entry-text">{entry.text}</p>
      {entry.undoable && said === null && <div className="proactive-actions"><button type="button" className="btn small" onClick={undo}>Undo</button></div>}
      {failed !== null && <p className="proactive-refusal" role="alert">{failed}</p>}
      {said !== null && <p className="proactive-offer-state" role="status">{said}</p>}
    </article>
  )
}

/** What Regent did, newest first. */
export function ActivityTab({ state }: { state: ProactiveState | null }): JSX.Element {
  if (state === null) return <p className="proactive-empty">Loading…</p>
  if (state.activity.length === 0) return <p className="proactive-empty">Nothing yet. What Regent does on its own shows up here.</p>
  const entries = [...state.activity].sort((a, b) => b.at - a.at)
  return <div className="proactive-list" data-testid="activity-tab">{entries.map((e) => <Entry key={e.id} entry={e} />)}</div>
}
