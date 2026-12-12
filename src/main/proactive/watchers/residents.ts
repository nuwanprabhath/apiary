import { randomUUID } from 'node:crypto'
import type { Signal, SignalKind } from '@shared/domain/proactive'
import { isRecord } from '@shared/guards'
import { ignoreErrors } from '@shared/ignoreErrors'

const KIND: Record<string, SignalKind> = {
  conflict: 'mrConflict',
  pipelineFailed: 'mrPipelineFailed',
  pipelineRequested: 'mrPipelineRequested',
  draftsStale: 'mrDraftsStale',
}

type Facts = Record<string, string | number | boolean>

function factsOf(branch: string, raw: unknown): Facts {
  const facts: Facts = { branch }
  if (!isRecord(raw)) return facts
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') facts[k] = v
  }
  return facts
}

/** The MR desk's `mra signals --json` as signals on the MR; an entry it cannot read is dropped. */
export function parseMraSignals(stdout: string, now: number): Signal[] {
  const raw: unknown = ignoreErrors(() => JSON.parse(stdout) as unknown, 'the program printed something that is not JSON')
  if (!isRecord(raw) || !Array.isArray(raw.signals)) return []
  const out: Signal[] = []
  for (const s of raw.signals as unknown[]) {
    if (!isRecord(s) || typeof s.kind !== 'string') continue
    const kind = KIND[s.kind]
    if (kind === undefined) continue
    if (typeof s.iid !== 'number' || !Number.isInteger(s.iid) || typeof s.project !== 'string' || typeof s.branch !== 'string') continue
    out.push({
      id: randomUUID(), kind, at: now,
      subject: { type: 'mr', project: s.project, iid: s.iid },
      baseImportance: 'minor',
      facts: factsOf(s.branch, s.facts),
    })
  }
  return out
}
