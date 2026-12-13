import { isRecord } from '@shared/guards'
import { withoutFences } from '@shared/text'
import type { ResidentPending } from '@shared/domain/residents'
import type { MrHead, ResidentUserActions, UserAction } from '../kindTypes'

const LINE_MAX = 160

function parseJson(stdout: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(stdout)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** The MR `mra ready` printed (its JSON carries `title`, `target_branch` and `sha`), or null. */
export function mrHeadOf(stdout: string): MrHead | null {
  const parsed = parseJson(stdout)
  if (parsed === null) return null
  const { title, target_branch: targetBranch, sha } = parsed
  return typeof title === 'string' && typeof targetBranch === 'string' && typeof sha === 'string' ? { title, targetBranch, sha } : null
}

const noteLine = (text: string): string => {
  const line = withoutFences(text).trim().split('\n')[0] ?? ''
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line
}

const records = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])
const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

function draftsCard(iid: number, title: string, stdout: string): { summary: string } | { problem: string } {
  const parsed = parseJson(stdout)
  if (parsed === null || !Array.isArray(parsed.drafts)) return { problem: 'mra draft list did not list the drafts' }
  const drafts = records(parsed.drafts)
  if (drafts.length === 0) return { problem: `!${String(iid)} has no draft comments to publish` }
  const lines = drafts.map((d) => {
    const replyTo = asText(d.reply_to)
    if (replyTo !== '') return `- reply in thread ${replyTo.slice(0, 8)}: ${noteLine(asText(d.body))}`
    const where = asText(d.file) !== '' ? `${asText(d.file)}${asText(d.line) !== '' ? `:${asText(d.line)}` : ''}` : 'on the MR'
    return `- ${where}${d.outdated === true ? ' (outdated)' : ''}: ${noteLine(asText(d.body))}`
  })
  const noun = drafts.length === 1 ? 'draft comment' : 'draft comments'
  return { summary: [`Publish ${String(drafts.length)} ${noun} on !${String(iid)}: ${title}`, ...lines].join('\n') }
}

function threadNotes(stdout: string): { author: string; body: string }[] | null {
  const parsed = parseJson(stdout)
  if (parsed === null || !Array.isArray(parsed.notes)) return null
  return records(parsed.notes).map((n) => ({ author: asText(n.author), body: asText(n.body) }))
}

function threadCard(action: Extract<UserAction, { discussionId: string }>, title: string, stdout: string): { summary: string } | { problem: string } {
  const notes = threadNotes(stdout)
  const last = notes?.at(-1)
  if (notes === null || last === undefined) return { problem: `mra thread did not show discussion ${action.discussionId}` }
  const quote = (n: { author: string; body: string }): string => `@${n.author}: ${noteLine(n.body)}`
  const iid = String(action.iid)
  if (action.kind === 'reply') {
    return { summary: [`Reply on !${iid}: ${title}`, `Last in the thread: ${quote(last)}`, 'Your reply:', action.body].join('\n') }
  }
  const first = notes[0] ?? last
  return { summary: [`Resolve a thread on !${iid}: ${title}`, `Started by ${quote(first)}`, ...(notes.length > 1 ? [`Last: ${quote(last)}`] : [])].join('\n') }
}

const ref = (iid: number): string => `!${String(iid)}`

/** `request_user_action` for the MR desk: reads through `mra`, writes refused by mra unless the nonce matches. */
export const MR_DESK_USER_ACTIONS: ResidentUserActions = {
  readArgvs: (a) => [
    ['{bin:mra}', 'ready', ref(a.iid)],
    a.kind === 'publish_drafts' ? ['{bin:mra}', 'draft', 'list', ref(a.iid)] : ['{bin:mra}', 'thread', ref(a.iid), '--discussion', a.discussionId],
  ],
  card: (a, [ready = '', facts = '']) => {
    const head = mrHeadOf(ready)
    if (head === null) return { problem: 'mra ready did not give the title' }
    return a.kind === 'publish_drafts' ? draftsCard(a.iid, head.title, facts) : threadCard(a, head.title, facts)
  },
  actArgv: (a, bodyFile) => {
    if (a.kind === 'publish_drafts') return ['{bin:mra}', 'draft', 'publish', ref(a.iid)]
    if (a.kind === 'reply') return ['{bin:mra}', 'reply', ref(a.iid), '--discussion', a.discussionId, '--body-file', bodyFile]
    return ['{bin:mra}', 'resolve', ref(a.iid), a.discussionId]
  },
  bodyFile: (space) => `${space}/mra/state/reply.md`,
  nonceFile: (space) => `${space}/mra/state/action.nonce`,
  nonceEnv: 'MRA_ACTION_NONCE',
}

/**
 * The user's unpublished drafts, from `mra drafts` (`{ drafts: [{ iid, count }], total }`): nobody
 * else sees them until the user publishes, so the badge keeps them in view. Null for none, and for
 * output it cannot read.
 */
export function draftsPending(stdout: string): ResidentPending | null {
  const parsed = parseJson(stdout)
  const mrs = records(parsed?.drafts).filter((d) => typeof d.iid === 'number' && typeof d.count === 'number' && d.count > 0)
  const count = mrs.reduce((n, d) => n + (d.count as number), 0)
  if (count === 0) return null
  return {
    count,
    summary: count === 1 ? '1 unpublished draft' : `${String(count)} unpublished drafts`,
    items: mrs.map((d) => (d.count === 1 ? `!${asText(d.iid)}` : `!${asText(d.iid)} (${asText(d.count)})`)),
  }
}
