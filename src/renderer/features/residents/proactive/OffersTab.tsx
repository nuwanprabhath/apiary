import { type JSX, useState } from 'react'
import type { ChoiceTarget, Offer, OfferAction, OfferAnswer, ProactiveState, RuleSuggestion } from '@shared/domain/proactive'
import { formatMessageTime } from '@shared/time'
import { ChoiceDetail } from './ChoiceDetail'
import { answerOffer, ruleAction } from '../../../state/proactiveCommands'
import { ChevronIcon } from '../../../ui/icons/ChevronIcon'
import { describeError } from '../../../ui/errors'
import { focusAskedFor } from '../../../ui/focusUnlessTyping'

function actionLabel(a: OfferAction): string {
  switch (a.kind) {
    case 'ciJob': return `${a.op === 'retry' ? 'Retry' : 'Cancel'} job ${String(a.jobId)}`
    case 'sendToSession': return 'Send to the session'
    case 'startSession': return a.investigate ? 'Start an investigation' : 'Start a session'
    case 'askResident': return 'Ask a resident'
  }
}

const IMPORTANCE_LABEL: Record<Offer['importance'], string> = { urgent: 'Urgent', important: 'Important', minor: 'Minor' }

function stateText(offer: Offer): string {
  const last = offer.answers.at(-1)
  const where = last === undefined ? '' : ` ${last.via === 'slack' ? 'on Slack' : 'in Apiary'} ${formatMessageTime(last.at)}`
  switch (offer.state) {
    case 'offered': return ''
    case 'approved': return `Approved${where}`
    case 'declined': return `Declined${where}`
    case 'edited': return `Edited${where}`
    case 'delegated': return `Handed to a session${where}`
    case 'superseded': return `Superseded: ${offer.reports[0]?.text ?? 'something newer replaced it'}`
    case 'reported': return `Done: ${offer.reports.at(-1)?.text ?? 'finished'}`
    case 'expired': return 'Expired'
    case 'withdrawn': return 'Withdrawn'
  }
}

function WhyToggle({ open, onToggle }: { open: boolean; onToggle: () => void }): JSX.Element {
  return (
    <button type="button" className="proactive-disclosure-toggle" aria-expanded={open} onClick={onToggle}>
      Why
      <ChevronIcon expanded={open} />
    </button>
  )
}

function EditField({ onSend, onCancel }: { onSend: (text: string) => void; onCancel: () => void }): JSX.Element {
  const [text, setText] = useState('')
  return (
    <input
      ref={focusAskedFor}
      className="proactive-input"
      aria-label="What to do instead"
      placeholder="What to do instead"
      value={text}
      onChange={(e) => { setText(e.target.value) }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && text.trim() !== '') onSend(text.trim())
        else if (e.key === 'Escape') { e.stopPropagation(); onCancel() }
      }}
    />
  )
}

function Choices({ offer, targets, why }: { offer: Offer; targets: ChoiceTarget[]; why: JSX.Element }): JSX.Element {
  // Two choices can share a kind, so the choice's place in the offer is its key, never its label.
  const slots = offer.choices.map((c, i) => ({ c, i, slot: `choice-${String(i)}` }))
  const [editing, setEditing] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const send = (answer: OfferAnswer): void => {
    setRefusal(null)
    answerOffer(offer.id, answer).then(setRefusal, (e: unknown) => { setRefusal(describeError(e).message) })
  }
  return (
    <>
      {slots.map(({ c, i, slot }) => <ChoiceDetail key={slot} action={c} target={targets[i]} index={i} numbered={slots.length > 1} />)}
      <div className="proactive-actions">
        {slots.length > 1
          ? slots.map(({ c, i, slot }) => (
            <button key={slot} type="button" className="btn small" disabled={targets[i]?.resolved !== true} onClick={() => { send({ kind: 'choice', index: i }) }}>{`${String(i + 1)} ${actionLabel(c)}`}</button>
          ))
          : <button type="button" className="btn small primary" disabled={targets[0]?.resolved !== true} onClick={() => { send({ kind: 'yes' }) }}>Yes</button>}
        <button type="button" className="btn small quiet" onClick={() => { send({ kind: 'no' }) }}>No</button>
        <button type="button" className="btn small quiet" onClick={() => { setEditing(true) }}>Edit…</button>
        {why}
      </div>
      {editing && <EditField onSend={(text) => { setEditing(false); send({ kind: 'edit', text }) }} onCancel={() => { setEditing(false) }} />}
      {refusal !== null && <p className="proactive-refusal" role="alert">{refusal}</p>}
    </>
  )
}

function OfferCard({ offer, targets }: { offer: Offer; targets: ChoiceTarget[] }): JSX.Element {
  const [whyOpen, setWhyOpen] = useState(false)
  const why = <WhyToggle open={whyOpen} onToggle={() => { setWhyOpen(!whyOpen) }} />
  const waiting = offer.state === 'offered'
  return (
    <article className="proactive-offer" data-waiting={waiting} data-importance={offer.importance} data-state={offer.state} data-testid={`offer-${offer.id}`}>
      <header className="proactive-offer-summary">{offer.summary}</header>
      {waiting
        ? (
          <>
            <p className="proactive-meta">{`${IMPORTANCE_LABEL[offer.importance]} · offered ${formatMessageTime(offer.createdAt)}`}</p>
            <Choices offer={offer} targets={targets} why={why} />
          </>
        )
        : (
          <div className="proactive-settled">
            <p className="proactive-offer-state">{stateText(offer)}</p>
            {why}
          </div>
        )}
      {whyOpen && <p className="proactive-why">{offer.why}</p>}
    </article>
  )
}

function SuggestionRow({ suggestion }: { suggestion: RuleSuggestion }): JSX.Element {
  return (
    <article className="proactive-offer" data-waiting="true" data-testid={`suggestion-${suggestion.id}`}>
      <header className="proactive-offer-summary">{suggestion.question}</header>
      <p className="proactive-meta">Suggested rule</p>
      <div className="proactive-actions">
        <button type="button" className="btn small primary" onClick={() => { ruleAction(suggestion.id, { kind: 'acceptSuggestion', suggestionId: suggestion.id }) }}>Yes</button>
        <button type="button" className="btn small quiet" onClick={() => { ruleAction(suggestion.id, { kind: 'rejectSuggestion', suggestionId: suggestion.id }) }}>No</button>
      </div>
    </article>
  )
}

/** Waiting offers first, then answered ones newest first, then the suggestions. */
export function OffersTab({ state }: { state: ProactiveState | null }): JSX.Element {
  if (state === null) return <p className="proactive-empty">Loading…</p>
  const offers = [...state.offers].sort((a, b) => Number(b.state === 'offered') - Number(a.state === 'offered') || b.createdAt - a.createdAt)
  if (offers.length === 0 && state.suggestions.length === 0) return <p className="proactive-empty">Nothing needs you. Regent offers things here when it notices them.</p>
  return (
    <div className="proactive-list" data-testid="offers-tab">
      {offers.map((o) => <OfferCard key={o.id} offer={o} targets={state.targets[o.id] ?? []} />)}
      {state.suggestions.map((s) => <SuggestionRow key={s.id} suggestion={s} />)}
    </div>
  )
}
