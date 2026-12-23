import { type JSX, useRef, useState } from 'react'
import type { HistorySuggestion } from '@shared/domain/proactive'
import type { SessionId } from '@shared/domain/ids'
import { cancelHistoryScan, keepHistory, runHistoryScan } from '../../../../state/proactiveCommands'
import { describeError } from '../../../../ui/errors'
import { ErrorBoundary } from '../../../../ui/ErrorBoundary'
import { Modal } from '../../../../ui/Modal'
import { focusAskedFor } from '../../../../ui/focusUnlessTyping'
import { useOpenSession } from '../../../workspace'
import { TickOption } from '../../fields/CheckboxSetting'
import { GROUP_LABELS } from './GroupsTable'
import { MODE_WORDS, scopeText } from './RulesList'

type Step = { at: 'closed' } | { at: 'disclosure' } | { at: 'busy' } | { at: 'results'; found: HistorySuggestion[] } | { at: 'error'; message: string }

const DAY_WORDS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** What a suggestion will store, in the words of the screens that show it afterwards. */
function Stored({ h }: { h: HistorySuggestion }): JSX.Element {
  if (h.kind === 'rule' && h.rule) {
    return (
      <span data-testid={`history-scan-stored-${h.id}`}>
        Rule: {GROUP_LABELS[h.rule.group].label} · {scopeText(h.rule.scope)} · {MODE_WORDS[h.rule.mode]}
      </span>
    )
  }
  const r = h.routine
  if (!r) return <span />
  return (
    <span data-testid={`history-scan-stored-${h.id}`}>
      Routine “{r.name}”, {r.days.map((d) => DAY_WORDS[d] ?? '').join(' ')} at {r.time}, added switched off. Instructions: {r.instructions === '' ? '(none)' : r.instructions}
    </span>
  )
}

/** "Learn from my history": a disclosure, one scan, then the suggestions to tick. Nothing is kept until Keep. */
export function HistoryScan(): JSX.Element {
  const [step, setStep] = useState<Step>({ at: 'closed' })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const run = useRef(0)
  const openSession = useOpenSession()
  const close = (): void => {
    run.current += 1
    if (step.at === 'busy' || step.at === 'results') cancelHistoryScan()
    setStep({ at: 'closed' })
  }
  const start = async (): Promise<void> => {
    const mine = ++run.current
    setStep({ at: 'busy' })
    try {
      const found = await runHistoryScan()
      if (mine !== run.current) return
      setTicked(new Set())
      setStep({ at: 'results', found })
    } catch (thrown) {
      if (mine !== run.current) return
      setStep({ at: 'error', message: describeError(thrown).message })
    }
  }
  const keep = async (): Promise<void> => {
    if (ticked.size === 0) cancelHistoryScan()
    else if (!(await keepHistory([...ticked]))) return
    run.current += 1
    setStep({ at: 'closed' })
  }
  const toggle = (id: string, on: boolean): void => {
    setTicked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }
  return (
    <>
      <button className="btn small" data-testid="proactive-history-scan-open" onClick={() => { setStep({ at: 'disclosure' }) }}>Learn from my history</button>
      {step.at !== 'closed' && (
        <ErrorBoundary label="This dialog">
          <Modal testId="history-scan-dialog" titleId="history-scan-title" onClose={close}>
            <h2 id="history-scan-title">Learn from my history</h2>
            {step.at === 'disclosure' && (
              <>
                <p data-testid="history-scan-disclosure">
                  This sends the topic summaries of your sessions to Anthropic once, to find things you do again and again. Nothing is kept unless you tick it.
                </p>
                <div className="modal-actions">
                  <button className="btn quiet" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Cancel</button>
                  <button className="btn primary" data-testid="history-scan-continue" onClick={() => { void start() }}>Continue</button>
                </div>
              </>
            )}
            {step.at === 'busy' && (
              <>
                <p className="settings-help" role="status" data-testid="history-scan-busy">Reading your session summaries…</p>
                <div className="modal-actions"><button className="btn quiet" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Cancel</button></div>
              </>
            )}
            {step.at === 'error' && (
              <>
                <span className="settings-help remote-pairing-error" role="alert" data-testid="history-scan-error">{step.message}</span>
                <div className="modal-actions"><button className="btn quiet" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Close</button></div>
              </>
            )}
            {step.at === 'results' && (
              <>
                {step.found.length === 0 && <p className="settings-help" data-testid="history-scan-none">Nothing you repeat often enough to suggest.</p>}
                <div className="proactive-consents">
                  {step.found.map((h) => (
                    <TickOption
                      key={h.id}
                      testId={`history-scan-item-${h.id}`}
                      label={h.text}
                      checked={ticked.has(h.id)}
                      onChange={(on) => { toggle(h.id, on) }}
                      help={(
                        <>
                          <Stored h={h} />
                          <span>
                            From:{' '}
                            {h.sessions.map((sid) => (
                              <button key={sid} type="button" className="btn small" data-testid={`history-scan-session-${sid}`} onClick={(e) => { e.preventDefault(); openSession(sid as SessionId) }}>
                                {sid.slice(0, 8)}
                              </button>
                            ))}
                          </span>
                        </>
                      )}
                    />
                  ))}
                </div>
                <div className="modal-actions">
                  <button className="btn quiet" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Cancel</button>
                  <button className="btn primary" data-testid="history-scan-keep" disabled={ticked.size === 0} onClick={() => { void keep() }}>Keep</button>
                </div>
              </>
            )}
          </Modal>
        </ErrorBoundary>
      )}
    </>
  )
}
