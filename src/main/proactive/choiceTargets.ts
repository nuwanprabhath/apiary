import type { ChoiceTarget, OfferAction } from '@shared/domain/proactive'

/** What main knows, asked by id: the only source of a choice's target name. */
export interface TargetLookup {
  session(id: string): { title: string } | null
  folder(id: string): { name: string } | null
  resident(id: string): { name: string } | null
}

const SHORT_ID = 8

/** The target of one choice, named from main's own data. A target main cannot find is `resolved: false`. */
export function describeChoice(a: OfferAction, look: TargetLookup): ChoiceTarget {
  switch (a.kind) {
    case 'askResident': {
      const r = look.resident(a.residentId)
      return r === null ? { resolved: false, name: 'An unknown resident', detail: '' } : { resolved: true, name: r.name, detail: '' }
    }
    case 'sendToSession': {
      const s = look.session(a.sessionId)
      const detail = a.sessionId.slice(0, SHORT_ID)
      return s === null ? { resolved: false, name: 'A session Apiary cannot find', detail } : { resolved: true, name: s.title, detail }
    }
    case 'startSession': {
      const f = look.folder(a.folderId)
      if (f === null) return { resolved: false, name: 'A folder Apiary cannot find', detail: '' }
      return { resolved: true, name: f.name, detail: '' }
    }
    case 'ciJob': return { resolved: true, name: a.project, detail: `job ${String(a.jobId)}` }
  }
}

/** The sentence a refused approval says, naming what could not be found. */
export function unresolvedReply(t: ChoiceTarget): string {
  return `${t.name}${t.detail === '' ? '' : ` (${t.detail})`}: Apiary cannot find the target of that choice, so it cannot be approved. Open Apiary to read the offer.`
}
