import type { SessionId } from '@shared/domain/ids'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { RunningNow } from '../../src/main/providers/runningSessions'
import type { RunningSession } from '../../src/main/providers/types'

/** One of a program Apiary did not start, unless said otherwise. */
export const runs = (sessionId: SessionId, over: Partial<RunningSession> = {}): RunningSession =>
  ({ sessionId, pid: 900, own: false, where: 'another program', status: null, ...over })

/** What `RunningSessions.look` answers when `sessions` are open and no agent has another; `null`: nobody can tell. */
export const runningNow = (sessions: readonly RunningSession[] | null = []): RunningNow =>
  new RunningNow(new Map(sessions === null ? [] : PROVIDER_IDS.map((id) => [id, { sessions: id === 'claude' ? sessions : [], unnamed: false }] as const)), new Set())
