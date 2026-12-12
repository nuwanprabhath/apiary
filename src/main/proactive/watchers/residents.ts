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

const MAX_ENTRIES = 50
const MAX_FACTS = 20
const MAX_TEXT = 200

type Facts = Record<string, string | number | boolean>

const shortText = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT

/** The branch plus the scalar facts, at most `MAX_FACTS` keys; null when a string in them is too long. */
function factsOf(branch: string, raw: unknown): Facts | null {
  const facts: Facts = {}
  if (branch !== '') facts.branch = branch
  if (!isRecord(raw)) return facts
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(facts).length >= MAX_FACTS) break
    if (typeof v === 'string') {
      if (!shortText(v) || !shortText(k)) return null
      facts[k] = v
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      if (shortText(k)) facts[k] = v
    }
  }
  return facts
}

function signalOf(s: unknown, now: number): Signal | null {
  if (!isRecord(s) || typeof s.kind !== 'string') return null
  const kind = KIND[s.kind]
  if (kind === undefined) return null
  const { iid, project, branch } = s
  if (typeof iid !== 'number' || !Number.isSafeInteger(iid) || iid < 1) return null
  if (!shortText(project) || !shortText(branch)) return null
  const facts = factsOf(branch, s.facts)
  if (facts === null) return null
  return { id: randomUUID(), kind, at: now, subject: { type: 'mr', project, iid }, baseImportance: 'minor', facts }
}

/** The MR desk's `mra signals --json` as signals on the MR; an entry it cannot read, or that is out of bounds, is dropped. */
export function parseMraSignals(stdout: string, now: number): Signal[] {
  const raw: unknown = ignoreErrors(() => JSON.parse(stdout) as unknown, 'the program printed something that is not JSON')
  if (!isRecord(raw)) return []
  const list = raw.signals
  if (!Array.isArray(list)) return []
  const out: Signal[] = []
  for (let i = 0; i < Math.min(list.length, MAX_ENTRIES); i++) {
    const entry: unknown = list[i]
    const signal = signalOf(entry, now)
    if (signal !== null) out.push(signal)
  }
  return out
}
