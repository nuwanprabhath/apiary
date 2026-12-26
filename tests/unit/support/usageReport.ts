import type { UsageAnswer, UsageSource } from '../../../src/main/statusBar/claudeUsage/usageCommand'
import type { Limits } from '../../../src/main/statusBar/claudeUsage/limits'
import type { AccountInfo } from '@shared/domain/accounts'

/** One entry of `usage_report.rate_limits.limits`, in the shape Claude Code 2.1.358 writes; the numbers are made up. */
export const limitEntry = (kind: string, percent: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind, group: kind === 'session' ? 'session' : 'weekly', percent, resets_at: '2026-10-01T04:50:00.000Z', scope: null, severity: 'normal', is_active: false, ...over,
})

/** The `stream-json` lines of a `/usage` run; without `limits`, one that reports no usage (a signed-out folder). */
export function usageOutput(limits: unknown[] | null, version = '2.1.358'): string {
  const lines = [
    { type: 'system', subtype: 'init', claude_code_version: version, tools: [], mcp_servers: [] },
    {
      type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'made up' }] },
      ...(limits === null ? {} : { usage_report: { session: { total_cost_usd: 0 }, rate_limits: { limits, extra_usage: { is_enabled: false } } } }),
    },
    { type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: 'made up' },
  ]
  return `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`
}

/** What `createExec` throws when a program fails. */
export const execFailure = (cause: { code?: number; killed?: boolean }, output = 'private output'): Error =>
  new Error(output, { cause: Object.assign(new Error('failed'), cause) })

/** A source answering from `answer`, which may throw, and counting its runs by account. */
export function fakeUsageSource(answer: (account: AccountInfo) => UsageAnswer | Promise<UsageAnswer>) {
  const asked: string[] = []
  const listeners = new Set<() => void>()
  let allowed = true
  let found = true
  let version: string | null = '2.1.358'
  let looked = true
  const source: UsageSource = {
    allowed: () => allowed,
    found: () => found,
    looked: () => looked,
    version: () => version,
    onAllowedChanged: (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    read: async (account) => { asked.push(account.id); return answer(account) },
  }
  /** What a look found; null for one that has not ended. */
  const look = (at: { version: string | null } | null): void => { looked = at !== null; found = at !== null; version = at?.version ?? null; for (const fn of listeners) fn() }
  return { source, asked, look, find: (on: boolean) => { found = on; for (const fn of listeners) fn() }, allow: (on: boolean) => { allowed = on; for (const fn of listeners) fn() } }
}

export const limitsAnswer = (limits: Omit<Limits, 'fetchedAt'>, fetchedAt = Date.now()): UsageAnswer => ({ kind: 'limits', limits: { ...limits, fetchedAt } })

