import { type JSX, useState } from 'react'
import { actionText, type ChoiceTarget, type OfferAction } from '@shared/domain/proactive'
import { ChevronIcon } from '../../../ui/icons/ChevronIcon'

/** Longer than this, the block starts short and says "Show all". */
const SHORT = 280

/** What the choice does and to what, from main's names for its target, never the agent's summary. */
function choiceHead(a: OfferAction, t: ChoiceTarget): string {
  const detail = t.detail === '' ? '' : ` (${t.detail})`
  switch (a.kind) {
    case 'ciJob': return `${a.op === 'retry' ? 'Retry' : 'Cancel'} job ${String(a.jobId)} on ${t.name}`
    case 'sendToSession': return `Send to the session ${t.name}${detail}`
    case 'askResident': return `Ask the resident ${t.name}`
    case 'startSession': {
      const where = a.worktree === undefined ? '' : `, new worktree ${a.worktree.name} on branch ${a.worktree.branch}`
      return `${a.investigate ? 'Start an investigation' : 'Start a session'} in ${t.name}${where}`
    }
  }
}

function Body({ text }: { text: string }): JSX.Element {
  const [all, setAll] = useState(false)
  const long = text.length > SHORT
  return (
    <>
      <pre className="proactive-choice-body" data-expanded={all || !long} tabIndex={0} aria-label="The full text this choice sends">{text}</pre>
      {long && (
        <button type="button" className="proactive-disclosure-toggle" aria-expanded={all} onClick={() => { setAll(!all) }}>
          {all ? 'Show less' : `Show all ${String(text.length)} characters`}
          <ChevronIcon expanded={all} />
        </button>
      )}
    </>
  )
}

/** One choice of an offer: its target and its full text. A target main did not send reads as unknown. */
export function ChoiceDetail({ action, target, index, numbered }: { action: OfferAction; target: ChoiceTarget | undefined; index: number; numbered: boolean }): JSX.Element {
  const t = target ?? { resolved: false, name: 'A target Apiary cannot name', detail: '' }
  const body = actionText(action)
  return (
    <div className="proactive-choice" data-testid={`choice-${String(index)}`} data-resolved={t.resolved}>
      <div className="proactive-choice-head">{`${numbered ? `${String(index + 1)} ` : ''}${choiceHead(action, t)}`}</div>
      {action.kind === 'sendToSession' && action.resumeFirst === true && <p className="proactive-offer-state">Resumes the session first</p>}
      {!t.resolved && <p className="proactive-refusal">Apiary cannot find the target of this choice, so it cannot be approved.</p>}
      {body !== null && <Body text={body} />}
    </div>
  )
}
