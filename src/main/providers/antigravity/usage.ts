/** The limits `agy usage --json` reports: it asks the program, never a token or an endpoint. */
import type { ProviderUsage, UsageWindow } from '@shared/domain/provider'
import { isRecord } from '@shared/guards'
import type { ProgramRun } from '../program/programRuns'
import { agyProgram, type AgyProgram } from './runAgy'

export interface AntigravityUsageDeps extends AgyProgram {
  run: ProgramRun
  now: () => number
}

export const USAGE_TIMEOUT_MS = 20_000

const textField = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** One limit, or null for a bucket that does not say how much is left. Other fields are dropped. */
function bucketWindow(group: string | null, bucket: unknown): UsageWindow | null {
  if (!isRecord(bucket) || typeof bucket.remaining_fraction !== 'number') return null
  const reset = Date.parse(textField(bucket.reset_time) ?? '')
  const name = textField(bucket.name) ?? textField(bucket.window) ?? 'Limit'
  return {
    group,
    label: name.replace(/ Remaining$/, ''),
    usedPercent: Math.min(100, Math.max(0, (1 - bucket.remaining_fraction) * 100)),
    resetsAtMs: Number.isNaN(reset) ? null : reset,
  }
}

/** The report after whatever a login profile printed; null when it is not JSON. */
function reportIn(out: string): unknown {
  const at = out.search(/^\{/m)
  if (at === -1) return null
  try {
    return JSON.parse(out.slice(at))
  } catch {
    return null
  }
}

function windowsOf(report: unknown): UsageWindow[] {
  const command = isRecord(report) ? report.command : null
  const data = isRecord(command) ? command.data : null
  const groups: unknown = isRecord(data) ? data.groups : null
  if (!Array.isArray(groups)) return []
  return groups.flatMap((group: unknown) => {
    if (!isRecord(group) || !Array.isArray(group.buckets)) return []
    return group.buckets.map((b: unknown) => bucketWindow(textField(group.name), b)).filter((w) => w !== null)
  })
}

export function createAntigravityUsage(deps: AntigravityUsageDeps): () => Promise<ProviderUsage> {
  let running: Promise<ProviderUsage> | null = null
  const read = async (): Promise<ProviderUsage> => {
    const windows = windowsOf(reportIn(await deps.run(agyProgram(deps), ['usage', '--json'])))
    if (windows.length === 0) throw new Error('agy usage gave no limits that could be read')
    return { windows, fetchedAtMs: deps.now() }
  }
  return () => (running ??= read().finally(() => { running = null }))
}
