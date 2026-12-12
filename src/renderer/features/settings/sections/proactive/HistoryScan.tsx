import { type JSX, useState } from 'react'
import type { HistorySuggestion } from '@shared/domain/proactive'
import type { SessionId } from '@shared/domain/ids'
import { keepHistory, runHistoryScan } from '../../../../state/proactiveCommands'
import { describeError } from '../../../../ui/errors'
import { ErrorBoundary } from '../../../../ui/ErrorBoundary'
import { Modal } from '../../../../ui/Modal'
import { focusAskedFor } from '../../../../ui/focusUnlessTyping'
import { useOpenSession } from '../../../workspace'
import { CheckboxSetting } from '../../fields/CheckboxSetting'

type Step = { at: 'closed' } | { at: 'disclosure' } | { at: 'busy' } | { at: 'results'; found: HistorySuggestion[] } | { at: 'error'; message: string }

/** "Learn from my history": a disclosure, one scan, then the suggestions to tick. Nothing is kept until Keep. */
export function HistoryScan(): JSX.Element {
  const [step, setStep] = useState<Step>({ at: 'closed' })
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set())
  const openSession = useOpenSession()
  const close = (): void => { setStep({ at: 'closed' }) }
  const run = async (): Promise<void> => {
    setStep({ at: 'busy' })
    try {
      const found = await runHistoryScan()
      setTicked(new Set())
      setStep({ at: 'results', found })
    } catch (thrown) {
      setStep({ at: 'error', message: describeError(thrown).message })
    }
  }
  const keep = async (): Promise<void> => {
    if (ticked.size > 0 && !(await keepHistory([...ticked]))) return
    close()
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
                  <button className="btn" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Cancel</button>
                  <button className="btn primary" data-testid="history-scan-continue" onClick={() => { void run() }}>Continue</button>
                </div>
              </>
            )}
            {step.at === 'busy' && <p className="settings-help" role="status" data-testid="history-scan-busy">Reading your session summaries…</p>}
            {step.at === 'error' && (
              <>
                <span className="settings-help remote-pairing-error" role="alert" data-testid="history-scan-error">{step.message}</span>
                <div className="modal-actions"><button className="btn" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Close</button></div>
              </>
            )}
            {step.at === 'results' && (
              <>
                {step.found.length === 0 && <p className="settings-help" data-testid="history-scan-none">Nothing you repeat often enough to suggest.</p>}
                <div className="proactive-consents">
                  {step.found.map((h) => (
                    <CheckboxSetting
                      key={h.id}
                      testId={`history-scan-item-${h.id}`}
                      label={h.text}
                      checked={ticked.has(h.id)}
                      onChange={(on) => { toggle(h.id, on) }}
                      help={(
                        <>
                          <span>{h.kind === 'rule' ? 'A rule' : 'A routine, added switched off'}</span>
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
                  <button className="btn" data-testid="history-scan-cancel" ref={focusAskedFor} onClick={close}>Cancel</button>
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
