/** Codex's usage windows: read for the meter, kept up to date, and asked when a limit lifts. */
import type { ProviderUsage, UsageWindow } from '@shared/domain/provider'
import { clamp, isFiniteNumber, isRecord } from '@shared/guards'
import type { CodexClient } from './client'
import { codexText } from './fields'
import { CODEX_RPC, CodexError } from './rpc'

interface LimitWindow { usedPercent: number; minutes: number | null; resetsAtMs: number | null }
interface CodexLimit { name: string | null; windows: ReadonlyMap<string, LimitWindow> }
/** By `limitId`. */
export type CodexLimits = ReadonlyMap<string, CodexLimit>

const WINDOWS = ['primary', 'secondary']
/** The limit an answer means when it names none. */
const MAIN_LIMIT = 'codex'

/** A window as sent, its gaps filled from what was known; null when nobody has said how much is used. */
function readWindow(sent: unknown, before: LimitWindow | undefined): LimitWindow | null {
  if (!isRecord(sent)) return before ?? null
  const usedPercent = isFiniteNumber(sent.usedPercent) ? sent.usedPercent : before?.usedPercent
  if (usedPercent === undefined) return null
  return {
    usedPercent,
    minutes: isFiniteNumber(sent.windowDurationMins) ? sent.windowDurationMins : before?.minutes ?? null,
    resetsAtMs: isFiniteNumber(sent.resetsAt) ? sent.resetsAt * 1000 : before?.resetsAtMs ?? null,
  }
}

function merged(before: CodexLimits, sent: unknown): CodexLimits {
  if (!isRecord(sent)) return before
  const id = codexText(sent.limitId) || MAIN_LIMIT
  const known = before.get(id)
  const windows = new Map(WINDOWS.flatMap((key) => {
    const window = readWindow(sent[key], known?.windows.get(key))
    return window === null ? [] : [[key, window] as const]
  }))
  return new Map(before).set(id, { name: typeof sent.limitName === 'string' ? sent.limitName : known?.name ?? null, windows })
}

/** The answer to `account/rateLimits/read`: every limit, or the one an account has. */
export function readLimits(answer: unknown): CodexLimits {
  if (!isRecord(answer)) return new Map()
  const all = isRecord(answer.rateLimitsByLimitId) ? Object.entries(answer.rateLimitsByLimitId) : []
  if (all.length === 0) return merged(new Map(), answer.rateLimits)
  return all.reduce<CodexLimits>((limits, [limitId, limit]) => merged(limits, isRecord(limit) ? { limitId, ...limit } : null), new Map())
}

/** `account/rateLimits/updated` says only what changed: what it leaves out is as it was, never free again. */
export const updateLimits = (before: CodexLimits, params: unknown): CodexLimits => merged(before, isRecord(params) ? params.rateLimits : null)

const WINDOW_UNITS: readonly [minutes: number, one: string, unit: string][] = [[10_080, 'Weekly', 'week'], [1_440, 'Daily', 'day'], [60, 'Hourly', 'hour']]

function windowLabel(minutes: number | null): string {
  if (minutes === null || minutes <= 0) return 'Limit'
  const [size, one, unit] = WINDOW_UNITS.find(([length]) => minutes % length === 0) ?? [1, '1-minute', 'minute']
  return minutes === size ? `${one} limit` : `${String(minutes / size)}-${unit} limit`
}

/** The one limit most accounts have needs no name of its own. */
const limitGroup = (id: string, name: string | null): string | null => name ?? (id === MAIN_LIMIT ? null : id)

export const usageWindows = (limits: CodexLimits): UsageWindow[] => [...limits].flatMap(([id, { name, windows }]) =>
  [...windows.values()].map((w) => ({ group: limitGroup(id, name), label: windowLabel(w.minutes), usedPercent: clamp(w.usedPercent, 0, 100), resetsAtMs: w.resetsAtMs })))

/**
 * When a usage limit lifts: once every used-up window has started again. Null when that is not known,
 * which is not the same as now. Codex's own words name a time too, in prose and without a zone, so they are not read.
 */
export function limitLiftsAt(limits: CodexLimits, now: number): number | null {
  const usedUp = [...limits.values()].flatMap(({ windows }) => [...windows.values()]).filter((w) => w.usedPercent >= 100)
  const times = usedUp.map(({ resetsAtMs }) => resetsAtMs ?? Infinity).filter((at) => at > now)
  const last = Math.max(...times)
  return Number.isFinite(last) ? last : null
}

const LIMITS = 'account/rateLimits/read'

/** Asks OpenAI through the program's own sign-in, and spends no tokens. */
export const askLimits = async (client: CodexClient, timeoutMs?: number): Promise<CodexLimits> => readLimits(await client.request(LIMITS, undefined, { timeoutMs }))

/** Rejects, rather than showing nothing used, for a sign-in Codex reports no limits for. */
export async function askUsage(client: CodexClient, now: () => number): Promise<ProviderUsage> {
  const limits = await askLimits(client).catch((e: unknown) => {
    throw e instanceof CodexError && e.code === CODEX_RPC.invalidRequest ? new Error('Codex says its limits only when you are signed in with ChatGPT', { cause: e }) : e
  })
  const windows = usageWindows(limits)
  if (windows.length === 0) throw new Error('Codex gave no limits that could be read')
  return { windows, fetchedAtMs: now() }
}
