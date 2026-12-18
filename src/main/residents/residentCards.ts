import { randomUUID } from 'node:crypto'
import type { CardAnswer, ResidentPermissionRequest } from '@shared/domain/residents'
import type { PendingPermission } from '../chat/protocol'

/** A tool use claude waits on (answered over stdin), or a question main asked itself (`askCard`, answered by `settle`). */
export type Waiting =
  | { request: ResidentPermissionRequest; pending: PendingPermission; settle?: undefined }
  | { request: ResidentPermissionRequest; pending?: undefined; settle: (answer: CardAnswer) => void }

/**
 * Shows the user a permission card that main itself asks (an `approve_mr` call) and resolves with
 * their answer; unanswered when `waitMs` passes first (the card is taken down) or the chat stops.
 * The summary is main's own words, never the agent's.
 */
export function askCard(waiting: Map<string, Waiting>, changed: () => void, card: { tool: string; summary: string; waitMs: number | null }): Promise<CardAnswer> {
  const requestId = randomUUID()
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | null = null
    const settle = (answer: CardAnswer): void => {
      if (timer !== null) clearTimeout(timer)
      resolve(answer)
    }
    waiting.set(requestId, { request: { requestId, tool: card.tool, summary: card.summary }, settle })
    if (card.waitMs !== null) {
      timer = setTimeout(() => {
        if (!waiting.delete(requestId)) return
        resolve('unanswered')
        changed()
      }, card.waitMs)
    }
    changed()
  })
}

/** Denies every question main asked: nobody is left to answer them. */
export function denyAsked(waiting: Map<string, Waiting>): void {
  for (const [id, w] of waiting) {
    if (w.settle === undefined) continue
    waiting.delete(id)
    w.settle('unanswered')
  }
}
