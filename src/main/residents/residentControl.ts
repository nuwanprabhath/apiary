import type { ResidentAttention, ResidentStatus } from '@shared/domain/residents'
import type { DigestJob } from '../knowledge/types'
import type { ResidentControl } from './mcp/toolKit'
import type { ResidentOutside } from './residentDelegation'
import type { Resident } from './residentStatus'
import { residentStatusReport } from './residentStatusReport'

export interface ResidentControlDeps {
  require: (id: string) => Resident
  all: () => Iterable<Resident>
  now: () => Date
  statusOf: (r: Resident, now: Date) => ResidentStatus
  digest: DigestJob | null
  awayRange: (() => { from: string; to: string } | null) | undefined
  setAttention: (id: string, attention: ResidentAttention | null) => void
  outside: ResidentOutside
}

/** What the `apiary_status` and attention tools reach, for the resident their token names. */
export function residentControl(d: ResidentControlDeps): ResidentControl {
  return {
    statusText: (id) => {
      const r = d.require(id)
      const now = d.now()
      const others = [...d.all()].filter((o) => o !== r).map((o) => d.statusOf(o, now))
      return residentStatusReport(r, { now, self: d.statusOf(r, now), others, digest: d.digest, awayRange: d.awayRange })
    },
    setAttention: (id, attention) => { d.setAttention(id, attention) },
    names: () => d.outside.names(),
    ask: (from, to, text) => d.outside.ask(from, to, text),
    check: (from, to) => d.outside.check(from, to),
    setActivity: (id, text) => { d.require(id).chat.setOwnActivity(text) },
    kindOf: (id) => d.outside.kindOf(id),
    currentOrigin: (id) => d.outside.currentOrigin(id),
  }
}
