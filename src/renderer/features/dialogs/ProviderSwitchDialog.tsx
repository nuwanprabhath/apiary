/**
 * The popup that carries a conversation to another agent. Its Continue button is the only
 * thing that sends the note, so who receives it is written beside it. The host keys it by request:
 * an answer that lands after it closed, or after it was opened for another session, changes nothing.
 */
import { type JSX, useEffect, useState } from 'react'
import type { SessionId } from '@shared/domain/ids'
import { HANDOVER_MAX_CHARS, type HandoverDraft, type HandoverFailure, type ProviderSwitch } from '@shared/domain/provider'
import { agentText, PROVIDERS } from '@shared/providers'
import { useActiveTabs } from '../../state/activeTabsStore'
import { useChat } from '../../state/chatStore'
import {
  cancelHandover, closeProviderSwitch, fetchHandoverDraft, type ProviderSwitchRequest, useProviderSwitchRequest, writeHandoverNote,
} from '../../state/providerSwitchStore'
import { treeStore } from '../../state/treeStore'
import { describeError } from '../../ui/errors'
import { Modal } from '../../ui/Modal'
import { useWorkspaceSelector } from '../workspace'
import { DialogBoundary } from './DialogBoundary'
import { NameText } from '../../ui/NameText'

/** Makes the switch once the popup has closed: starting the other agent takes a while. */
export type OnContinue = (from: SessionId, to: ProviderSwitch) => void

/** Why the box holds Apiary's draft rather than a note, in words; nothing where there is nothing to say. */
const WHY_NO_NOTE: Record<HandoverFailure, ((agent: string) => string) | null> = {
  unsupported: null,
  cancelled: null,
  off: (agent) => `${agent} is switched off`,
  'signed-out': (agent) => `${agent} is not signed in`,
  limit: (agent) => `${agent} has reached its usage limit`,
  offline: (agent) => `${agent} could not be reached`,
  timeout: (agent) => `${agent} took too long`,
  failed: (agent) => `${agent} could not write a note`,
}

const CARRIED: Record<NonNullable<HandoverDraft['carried']>, string> = {
  whole: 'The whole conversation goes with it.',
  shortened: 'The conversation is long: its newest part goes whole, and earlier requests are shortened.',
}

interface Box { text: string; source: 'draft' | 'note' | 'edited' }

/** The draft at once, then the old agent's note when it can write one; an edit is never written over. */
function useHandover({ sessionId, failed: before }: ProviderSwitchRequest) {
  const [draft, setDraft] = useState<HandoverDraft | null>(null)
  const [box, setBox] = useState<Box>(before === undefined ? { text: '', source: 'draft' } : { text: before.text, source: 'edited' })
  const [note, setNote] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [failure, setFailure] = useState<HandoverFailure | null>(null)
  const [error, setError] = useState<string | null>(before?.error ?? null)
  useEffect(() => {
    let live = true
    const failed = (e: unknown): void => { if (live) { setWriting(false); setError(describeError(e).message) } }
    fetchHandoverDraft(sessionId).then((made) => {
      if (!live) return
      setDraft(made)
      setBox((b) => (b.source === 'draft' ? { text: made.text, source: 'draft' } : b))
      if (made.writer === null) { setFailure(made.noWriterReason); return }
      setWriting(true)
      writeHandoverNote(sessionId).then((answer) => {
        if (!live) return
        setWriting(false)
        if (!answer.ok) { setFailure(answer.reason); return }
        setNote(answer.text)
        setBox((b) => (b.source === 'draft' ? { text: answer.text, source: 'note' } : b))
      }, failed)
    }, failed)
    return () => { live = false; cancelHandover(sessionId) }
  }, [sessionId])
  return { draft, box, setBox, note, writing, failure, error }
}

function ProviderSwitchDialog({ request, onContinue }: { request: ProviderSwitchRequest; onContinue: OnContinue }): JSX.Element {
  const { sessionId, to } = request
  const open = useWorkspaceSelector((s) => s.openSessions.get(sessionId))
  const session = open ?? treeStore.findSessionById(sessionId)
  const from = agentText(session?.provider ?? 'claude').label
  const target = PROVIDERS[to].text
  const { draft, box, setBox, note, writing, failure, error } = useHandover(request)

  const chat = useChat(sessionId)
  const working = useActiveTabs().some((t) => t.key === sessionId && (t.status === 'running' || t.status === 'waiting'))
    || chat?.status === 'busy'

  const go = (): void => {
    const handover = box.text.trim() === '' ? null : box.text
    closeProviderSwitch()
    onContinue(sessionId, { provider: to, handover, agreedRecipient: to, stopOld: working })
  }

  // Continuing now would send no note without the person having said so.
  const reading = draft === null && error === null
  // What the person has changed may carry less.
  const carried = box.source === 'edited' ? null : draft?.carried ?? null
  const why = failure === null ? null : WHY_NO_NOTE[failure]
  return (
    <Modal
      testId="provider-switch-dialog"
      titleId="provider-switch-title"
      onClose={closeProviderSwitch}
      wide
      className="provider-switch"
      initialFocusSelector='[data-testid="handover-text"]'
    >
      <h2 id="provider-switch-title">Continue in {target.label}</h2>
      {session !== null && (
        <p className="muted provider-switch-where" data-testid="handover-where">
          <NameText text={`${session.cwd}${session.gitBranch === null ? '' : ` · ${session.gitBranch}`}`} />
        </p>
      )}
      <div className="provider-switch-bar">
        <span className="muted provider-switch-source" data-testid="handover-source">
          {box.text === '' && box.source === 'edited' ? 'No note'
            : box.source === 'note' ? `Written by ${from}`
              : box.source === 'edited' ? 'Edited by you' : 'Quick draft made by Apiary'}
        </span>
        <button type="button" className="btn small" data-testid="handover-empty" onClick={() => { setBox({ text: '', source: 'edited' }) }}>
          Start without a note
        </button>
      </div>
      <textarea
        className="provider-switch-text"
        data-testid="handover-text"
        aria-label={`Note for ${target.label}`}
        maxLength={HANDOVER_MAX_CHARS}
        value={box.text}
        onChange={(e) => { setBox({ text: e.target.value, source: 'edited' }) }}
      />
      {reading && <p className="muted" role="status" data-testid="handover-reading">Reading the conversation…</p>}
      {writing && <p className="muted" role="status" data-testid="handover-writing">{from} is writing a better note…</p>}
      {carried !== null && <p className="muted" data-testid="handover-carried">{CARRIED[carried]}</p>}
      {why !== null && <p className="muted" data-testid="handover-reason">{why(from)}, so this is Apiary’s draft.</p>}
      {note !== null && box.source !== 'note' && (
        <div className="provider-switch-bar">
          <button type="button" className="btn small" data-testid="handover-use-note" onClick={() => { setBox({ text: note, source: 'note' }) }}>
            {`Use ${from}'s note`}
          </button>
        </div>
      )}
      {error !== null && <p className="provider-switch-error" role="alert" data-testid="handover-error">{error}</p>}
      <p className="muted" data-testid="handover-recipient">
        Sent to {target.recipient} when you continue. The old chat stays in the sidebar.
      </p>
      <div className="modal-actions">
        <button type="button" className="btn" data-testid="handover-cancel" onClick={closeProviderSwitch}>Cancel</button>
        <button type="button" className="btn primary" data-testid="handover-continue" disabled={reading && box.source === 'draft'} onClick={go}>
          {working ? `Stop ${from} and continue` : `Continue in ${target.label}`}
        </button>
      </div>
    </Modal>
  )
}

/** Draws the popup for whichever control asked for a switch. */
export function ProviderSwitchHost({ onContinue }: { onContinue: OnContinue }): JSX.Element | null {
  const request = useProviderSwitchRequest()
  if (request === null) return null
  return (
    <DialogBoundary onClose={closeProviderSwitch}>
      <ProviderSwitchDialog key={`${request.sessionId}:${request.to}`} request={request} onContinue={onContinue} />
    </DialogBoundary>
  )
}
