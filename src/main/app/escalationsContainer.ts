import { REGENT_KIND } from '@shared/domain/residents'
import type { SendResult } from '@shared/domain/chat'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { Escalate } from '../playbooks/escalateTool'
import { EscalationService } from '../escalations/escalationService'
import { createEscalationStore } from '../escalations/escalationStore'
import type { EscalationControl } from '../residents/mcp/toolKit'
import type { ContainerPaths } from './containerPaths'

/** What escalations reach of Regent and the session driver, which are built after the playbooks server that takes them. */
export interface EscalationOutside {
  residents: {
    names(): { id: string; kindId: string }[]
    note(id: string, o: { label: string; text: string; relisted?: true }): void
  }
  send(sessionId: string, text: string): Promise<SendResult>
}

export interface EscalationsParts {
  /** What the per-session server's `escalate_to_regent` calls. */
  escalate: Escalate
  /** Whether a session's turn end repeats an escalation Regent just took; true once (`EscalationService.takeRecent`). */
  takeRecent: (sessionId: string) => boolean
  /** Regent's `list_escalations` and `answer_escalation`. */
  control: EscalationControl
  /** Every resident status push: Regent's first non-asleep one makes it hear what is still open. */
  statuses(list: readonly { kind: string; state: string }[]): void
  /** What the privacy sweep, purge and export reach. */
  privacy: Pick<EscalationService, 'pruneOlderThan' | 'clear' | 'exportable'>
}

/**
 * Escalations from worker sessions to Regent: the store, the service, and the late connection to
 * Regent (a note to whichever one is enabled, the stable address) and to the session driver.
 * `titleOf` names the escalating session in the note.
 */
export function createEscalations(o: {
  paths: Pick<ContainerPaths, 'escalationsFile'>
  titleOf: (sessionId: string) => string | null
  /** Read when used: Regent and the driver are built after this. */
  residents: () => EscalationOutside['residents']
  send: EscalationOutside['send']
}): EscalationsParts {
  let awake = false
  const toRegent = (): ((label: string, text: string, relisted: boolean) => boolean) | null => {
    const residents = o.residents()
    const id = residents.names().find((n) => n.kindId === REGENT_KIND)?.id
    if (id === undefined) return null
    return (label, text, relisted) => {
      try {
        residents.note(id, { label, text, ...(relisted ? { relisted: true as const } : {}) })
        return true
      } catch (e) {
        log.warn('residents', 'a note to Regent was refused', { reason: errorMessage(e).slice(0, 100) })
        return false
      }
    }
  }
  const service = new EscalationService({ store: createEscalationStore(o.paths.escalationsFile), toRegent, toSession: () => o.send })
  return {
    privacy: service,
    escalate:({ sessionId }, input) => service.escalate({ sessionId, title: o.titleOf(sessionId) ?? sessionId }, input),
    takeRecent: (sessionId) => service.takeRecent(sessionId),
    control: { list: (status) => service.list(status), answer: (id, text) => service.answer(id, text) },
    statuses(list) {
      const now = list.some((r) => r.kind === REGENT_KIND && r.state !== 'asleep')
      const send = toRegent()
      // Awake is remembered only once the note could go, so a Regent that is not ready yet is told on its next push.
      if (now && !awake && send !== null) service.noteOpenTo(send)
      awake = now && (awake || send !== null)
    },
  }
}
