/** Subagents: sessions of their own, whose updates and questions OpenCode sends on the session that started them. */
import { isRecord } from '@shared/guards'
import { openCodeText } from './fields'

export interface ChildSession { id: string; title: string | null }

/** The subagent `carrier` (an update, a tool call, a listed session) belongs to; null for the conversation itself. */
export function childSessionOf(carrier: unknown): ChildSession | null {
  const meta = isRecord(carrier) && isRecord(carrier._meta) ? carrier._meta['opencode/child-session'] : undefined
  if (meta === undefined || meta === null) return null
  const id = isRecord(meta) ? openCodeText(meta.id) : ''
  return { id: id === '' ? 'unknown' : id, title: isRecord(meta) ? openCodeText(meta.title) || null : null }
}
