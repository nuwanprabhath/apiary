import { NEW_UPDATE, type ResidentAttention } from '@shared/domain/residents'

/**
 * The attention an answer of a turn the resident's claude started on its own sets: `NEW_UPDATE`
 * pointing at that answer. One more while an earlier update is still unread adds to its count and
 * keeps pointing at the earlier one, so "Show the update" starts where the person stopped reading.
 */
export function updateAttention(current: ResidentAttention | null, messageId: string): ResidentAttention {
  if (current?.messageId === undefined) return { ...NEW_UPDATE, messageId }
  const count = Math.max(current.count, 1) + 1
  return { count, summary: `${String(count)} new updates`, messageId: current.messageId }
}
