import { isRecord } from '@shared/guards'
import { parseEscalation, type Escalation } from '@shared/domain/escalation'
import { JsonStore } from '../fs/jsonStore'

export interface EscalationFile { escalations: Escalation[] }

/** `escalations.json`: what worker sessions escalated to Regent (mode 0600: it holds their summaries and the owner's answers). */
export function createEscalationStore(file: string): JsonStore<EscalationFile> {
  return new JsonStore<EscalationFile>({
    file,
    version: 1,
    private: true,
    parse: (raw) => ({
      escalations: isRecord(raw) && Array.isArray(raw.escalations) ? raw.escalations.map(parseEscalation).filter((e): e is Escalation => e !== null) : [],
    }),
    fallback: () => ({ escalations: [] }),
  })
}
