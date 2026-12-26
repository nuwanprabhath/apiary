import type { SessionProvider } from '@shared/domain/ids'
import { UNRECORDED_PROVIDER } from '@shared/domain/provider'

interface Jobs<Job> {
  read: (sessionId: string, now: number) => Promise<readonly Job[]>
  lastKnown: (sessionId: string, now: number) => readonly Job[]
}

/** CronCreate is Claude Code's: a session of another provider has no scheduled job to bring back. */
export function claudeJobsOnly<Job>(providerOf: (sessionId: string) => SessionProvider | null, source: Jobs<Job>): Jobs<Job> {
  const claude = (id: string): boolean => (providerOf(id) ?? UNRECORDED_PROVIDER) === 'claude'
  return {
    read: (id, now) => (claude(id) ? source.read(id, now) : Promise.resolve([])),
    lastKnown: (id, now) => (claude(id) ? source.lastKnown(id, now) : []),
  }
}
