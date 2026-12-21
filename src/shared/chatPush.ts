import type { ChatPush, ChatState } from './domain/chat'

/**
 * The push for `next`, given the state pushed before it (`null` for a session's first push). A
 * delta carries the top-level fields whose value is a different object or primitive (`!==`);
 * the state moving to another session (`/clear`) or ending is always sent whole.
 */
export function chatPush(prev: ChatState | null, next: ChatState): ChatPush {
  if (prev === null || next.status === 'exited' || prev.sessionId !== next.sessionId || prev.previousSessionId !== next.previousSessionId) {
    return { kind: 'full', state: next }
  }
  const changes: Record<string, unknown> = {}
  for (const key of Object.keys(next) as (keyof ChatState)[]) {
    if (key !== 'seq' && prev[key] !== next[key]) changes[key] = next[key]
  }
  return {
    kind: 'delta', sessionId: next.sessionId, previousSessionId: next.previousSessionId, base: prev.seq, seq: next.seq,
    changes,
  }
}

/**
 * The state after `push`, or `'refetch'` when it cannot be applied onto `snapshot`: none, or one from
 * outside the span the delta covers. Anywhere inside it will do, since `changes` holds each field's
 * final value and not a step towards it.
 */
export function applyChatPush(snapshot: ChatState | null, push: ChatPush): ChatState | 'refetch' {
  if (push.kind === 'full') return push.state
  if (snapshot === null || snapshot.seq < push.base || snapshot.seq > push.seq) return 'refetch'
  return { ...snapshot, ...push.changes, seq: push.seq }
}

/**
 * One push that does what `held` and then `next` would, for a sender that can only keep one of them.
 * Keeping just the newest loses what `held` changed, or the whole state a window is waiting for.
 */
export function mergeChatPush(held: ChatPush, next: ChatPush): ChatPush {
  if (next.kind === 'full') return next
  if (held.kind === 'full') {
    const state = applyChatPush(held.state, next)
    return state === 'refetch' ? next : { kind: 'full', state }
  }
  if (held.seq !== next.base) return next
  return { ...next, base: held.base, changes: { ...held.changes, ...next.changes } }
}
