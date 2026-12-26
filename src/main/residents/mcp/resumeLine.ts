import { agentTime, DAY_MS } from '@shared/time'
import type { SessionId, SessionProvider } from '@shared/domain/ids'
import { ASSISTANT_PROVIDER } from '@shared/domain/provider'
import type { SessionHit } from '@shared/domain/residents'
import { agentPlace, agentText, PROVIDERS } from '@shared/providers'
import type { ResumeFacts } from '../../knowledge/types'
import type { ToolDeps } from './toolKit'

const LARGE_MESSAGES = 1000
const LARGE_BYTES = 2_000_000
const MONTH_DAYS = 30
const DAYS_AS_DAYS = 60

const counted = (n: number, unit: string): string => `${String(n)} ${unit}${n === 1 ? '' : 's'} ago`

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return counted(minutes, 'minute')
  if (ms < DAY_MS) return counted(Math.floor(minutes / 60), 'hour')
  const days = Math.floor(ms / DAY_MS)
  return days < DAYS_AS_DAYS ? counted(days, 'day') : counted(Math.floor(days / MONTH_DAYS), 'month')
}

function conversationSize(size: NonNullable<ResumeFacts['size']>): string {
  const { unit, count } = size
  if (unit === 'tokens') return count < 1000 ? `about ${String(count)} tokens of context` : `about ${String(Math.round(count / 1000))}k tokens of context`
  if (unit === 'messages') return `${count >= LARGE_MESSAGES ? 'large: ' : ''}${count.toLocaleString('en-US')} messages`
  const amount = count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)} MB` : `${String(Math.max(1, Math.round(count / 1000)))} KB`
  return `${count >= LARGE_BYTES ? 'large: ' : ''}${amount} of transcript`
}

function branchText(f: ResumeFacts): string {
  const on = f.branch === null || f.branch === '' ? '' : `on branch ${f.branch}`
  if (f.folder === null) return on
  const note = f.folder.state === 'gone' ? '(its folder no longer exists)' : `(its folder is now on ${f.folder.branch})`
  return on === '' ? note : `${on} ${note}`
}

/** "last active <time> (9 days ago), about 140k tokens of context, on branch x". */
export function factsText(f: ResumeFacts, now = Date.now()): string {
  const active = `last active ${agentTime(f.lastActive)} (${ago(now - f.lastActive)})`
  return [active, f.size === null ? '' : conversationSize(f.size), branchText(f)].filter((s) => s !== '').join(', ')
}

/** The agent's name for a session's line; '' while only Claude is in play, so those lines name no agent. */
export function agentName(deps: ToolDeps, provider: SessionProvider | undefined): string {
  const of = provider ?? 'claude'
  return of !== ASSISTANT_PROVIDER || deps.providers?.several() === true ? agentText(of).label : ''
}

/** What a list ends with when sessions are not shown, and where to allow it; '' when all are. */
export function withheldNote(deps: ToolDeps): string {
  return (deps.providers?.withheld() ?? []).filter((w) => w.count > 0).map((w) => {
    const name = PROVIDERS[w.provider].text.label
    const what = w.count === 1 ? 'session is' : 'sessions are'
    return `\n${String(w.count)} ${name} ${what} not shown to you. The owner can allow it: ${name} switched on in ${agentPlace(w.provider)}, and Settings → Privacy.`
  }).join('')
}

const resumeFactsOf = async (deps: ToolDeps, id: SessionId): Promise<ResumeFacts | null> => (await deps.knowledge?.resumeFacts?.(id)) ?? null

/** One `find_sessions` hit. The folder is named, never its path. */
async function hitLine(hit: SessionHit, deps: ToolDeps): Promise<string> {
  const facts = await resumeFactsOf(deps, hit.sessionId) ?? { lastActive: hit.lastActive, size: null, branch: hit.branch, folder: null }
  const folder = hit.folder.split(/[/\\]/).filter((p) => p !== '').at(-1) ?? ''
  const about = factsText(facts)
  const why = hit.topic !== null ? `${hit.reason}: ${hit.topic}` : hit.reason
  const snippet = hit.snippet !== null ? ` — ${hit.snippet}` : ''
  const agent = agentName(deps, deps.session(hit.sessionId)?.provider)
  return `- ${hit.title} (id: ${hit.sessionId}) · ${agent === '' ? '' : `${agent} · `}${folder === '' ? '' : `${folder} · `}${about} · ${why}${snippet}`
}

/** Every hit's line, one at a time so that folders shared between hits are looked up once. */
export async function hitLines(hits: readonly SessionHit[], deps: ToolDeps): Promise<string> {
  const lines: string[] = []
  for (const hit of hits) lines.push(await hitLine(hit, deps))
  return lines.join('\n')
}

/** The line `read_session` starts with, or '' when nothing is known. */
export async function readHeading(deps: ToolDeps, id: SessionId, title: string): Promise<string> {
  const facts = await resumeFactsOf(deps, id)
  const agent = agentName(deps, deps.session(id)?.provider)
  const name = agent === '' ? title : `${title} (${agent})`
  if (facts === null) return agent === '' ? '' : `${name}\n`
  return `${name}: ${factsText(facts)}\n`
}

/**
 * Ask before sending: undefined when the session is running (or nobody can tell), else what a
 * resume of it brings back, in brackets ready for the answer, or '' when that is unknown.
 */
export async function resumedNote(deps: ToolDeps, id: SessionId): Promise<string | undefined> {
  if (deps.isRunning?.(id) !== false) return undefined
  const facts = await resumeFactsOf(deps, id)
  if (facts === null) return ''
  const size = facts.size === null ? '' : `, ${conversationSize(facts.size)}`
  const agent = agentName(deps, deps.session(id)?.provider)
  return ` (${agent === '' ? '' : `${agent}, `}last active ${ago(Date.now() - facts.lastActive)}${size})`
}
