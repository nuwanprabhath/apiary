import { type JSX, useState } from 'react'
import type { ActivityEntry, ProactiveState } from '@shared/domain/proactive'
import { apiaryToolName, type ResidentRefusal } from '@shared/domain/residents'
import { formatMessageTime } from '@shared/time'
import { undoActivity } from '../../../state/proactiveCommands'
import { describeError } from '../../../ui/errors'
import { SentMessages } from './SentMessages'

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
    <article className="proactive-offer" data-kind={entry.kind} data-testid={`activity-${entry.id}`}>
      <p className="proactive-entry-text">{entry.text}</p>
      <p className="proactive-meta">
        <span className="proactive-entry-kind">{KIND_LABEL[entry.kind]}</span>
        {' · '}
        <time dateTime={new Date(entry.at).toISOString()}>{formatMessageTime(entry.at)}</time>
      </p>
      {entry.undoable && said === null && <div className="proactive-actions"><button type="button" className="btn small" onClick={undo}>Undo</button></div>}
      {failed !== null && <p className="proactive-refusal" role="alert">{failed}</p>}
      {said !== null && <p className="proactive-offer-state" role="status">{said}</p>}
    </article>
  )
}

/** One kind of call Regent made that came back refused or failed: which tool, how often, the last time and what it said. */
function Refusal({ refusal }: { refusal: ResidentRefusal }): JSX.Element {
  const tool = apiaryToolName(refusal.tool)
  const times = refusal.count === 1 ? 'once' : `${String(refusal.count)} times`
  return (
    <article className="proactive-offer" data-kind="refused" data-testid="activity-refusal">
      <header className="proactive-entry-kind">{`Refused: ${tool}, ${times}`}</header>
      <p className="proactive-meta">
        {refusal.count === 1 ? '' : 'Last '}
        <time dateTime={new Date(refusal.lastAt).toISOString()}>{formatMessageTime(refusal.lastAt)}</time>
      </p>
      <p className="proactive-entry-text">{refusal.reason}</p>
    </article>
  )
}

/**
 * What Regent did, newest first, under the calls it made since Apiary started that came back refused
 * or failed (a Regent stuck on one shows here before anyone wonders why nothing happened) and the
 * messages it sent to sessions.
 */
export function ActivityTab({ state, refusals }: { state: ProactiveState | null; refusals: readonly ResidentRefusal[] }): JSX.Element {
  if (state === null) return <p className="proactive-empty">Loading…</p>
  const entries = [...state.activity].sort((a, b) => b.at - a.at)
  return (
    <div className="proactive-groups-stack" data-testid="activity-tab">
      {refusals.length > 0 && (
        <section className="proactive-group" aria-label="Refused calls" data-testid="activity-refusals">
          <h3 className="proactive-section-head">Refused or failed calls since Apiary started</h3>
          <div className="proactive-list">{refusals.map((r) => <Refusal key={`${r.tool}\n${r.reason}`} refusal={r} />)}</div>
        </section>
      )}
      <SentMessages messages={state.messages} />
      {entries.length === 0
        ? <p className="proactive-empty">Nothing yet. What Regent does on its own shows up here.</p>
        : (
          <section className="proactive-group" aria-label="What Regent did">
            {(refusals.length > 0 || state.messages.length > 0) && <h3 className="proactive-section-head">What Regent did</h3>}
            <div className="proactive-list">{entries.map((e) => <Entry key={e.id} entry={e} />)}</div>
          </section>
        )}
    </div>
  )
}
