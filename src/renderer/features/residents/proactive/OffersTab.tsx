import { type JSX, useState } from 'react'
import type { ChoiceTarget, Offer, OfferAction, OfferAnswer, ProactiveState, RuleSuggestion } from '@shared/domain/proactive'
import { formatMessageTime } from '@shared/time'
import { ChoiceDetail } from './ChoiceDetail'
import { answerOffer, ruleAction } from '../../../state/proactiveCommands'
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

function Disclosure({ label, children }: { label: string; children: string }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="proactive-disclosure">
      <button type="button" className="proactive-disclosure-toggle" aria-expanded={open} onClick={() => { setOpen(!open) }}>
        {label} {open ? '▾' : '▸'}
      </button>
      {open && <p className="proactive-why">{children}</p>}
    </div>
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

function Choices({ offer, targets }: { offer: Offer; targets: ChoiceTarget[] }): JSX.Element {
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
        <button type="button" className="btn small" onClick={() => { send({ kind: 'no' }) }}>No</button>
        <button type="button" className="btn small" onClick={() => { setEditing(true) }}>Edit…</button>
      </div>
      {editing && <EditField onSend={(text) => { setEditing(false); send({ kind: 'edit', text }) }} onCancel={() => { setEditing(false) }} />}
      {refusal !== null && <p className="proactive-refusal" role="alert">{refusal}</p>}
    </>
  )
}

function OfferCard({ offer, targets }: { offer: Offer; targets: ChoiceTarget[] }): JSX.Element {
  return (
    <article className="proactive-offer" data-importance={offer.importance} data-state={offer.state} data-testid={`offer-${offer.id}`}>
      <header className="proactive-offer-summary">{offer.summary}</header>
      {offer.state === 'offered' ? <Choices offer={offer} targets={targets} /> : <p className="proactive-offer-state">{stateText(offer)}</p>}
      <Disclosure label="Why">{offer.why}</Disclosure>
    </article>
  )
}

function SuggestionRow({ suggestion }: { suggestion: RuleSuggestion }): JSX.Element {
  return (
    <article className="proactive-offer proactive-suggestion" data-testid={`suggestion-${suggestion.id}`}>
      <header className="proactive-offer-summary">{suggestion.question}</header>
      <div className="proactive-actions">
        <button type="button" className="btn small primary" onClick={() => { ruleAction(suggestion.id, { kind: 'acceptSuggestion', suggestionId: suggestion.id }) }}>Yes</button>
        <button type="button" className="btn small" onClick={() => { ruleAction(suggestion.id, { kind: 'rejectSuggestion', suggestionId: suggestion.id }) }}>No</button>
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
