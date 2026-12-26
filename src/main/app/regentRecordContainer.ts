import type { SessionDriver } from '../driving/sessionDriver'
import { AloneWatches } from '../desk/aloneWatches'
import type { RegentRecord } from '../desk/deskPiece'
import { RegentRecordStore, type RegentRecordFile } from '../desk/regentRecordStore'
import { SentMessages, type SentMessagesDeps } from '../desk/sentMessages'
import type { ProactiveService } from '../proactive/proactiveService'
import type { AppService } from '../appService'
import type { SessionStore } from '../store/sessionStore'
import type { ContainerPaths } from './containerPaths'
import { createDriving, type TerminalTurnSources } from './drivingContainer'
import { sessionTitleFrom } from './sessionTitle'

export interface RegentRecordParts extends RegentRecord {
  /** What the privacy sweep, purge and export reach. */
  privacy: { pruneOlderThan(cutoffMs: number): number; clear(): void; exportable(): RegentRecordFile }
}

/** Regent's watches and what became of its messages, kept in one file (`regentRecordStore.ts`). */
export function createRegentRecord(o: {
  paths: Pick<ContainerPaths, 'regentSessionsFile'>
  store: Pick<SessionStore, 'getSession'>
  chat: SentMessagesDeps['chat']
  transcript: SentMessagesDeps['transcript']
  mayRead: SentMessagesDeps['mayRead']
  /** Shows the messages on Regent's Activity tab, with the rest of what every window hears of Regent; null in a test without it. */
  proactive: Pick<ProactiveService, 'setSentMessages' | 'changed'> | null
}): RegentRecordParts {
  const store = new RegentRecordStore(o.paths.regentSessionsFile)
  const watches = new AloneWatches(store)
  const messages = new SentMessages({
    store, chat: o.chat, transcript: o.transcript, titleOf: sessionTitleFrom(o.store), mayRead: o.mayRead, changed: () => { o.proactive?.changed() },
  })
  o.proactive?.setSentMessages(() => messages.shown())
  return {
    watches, messages,
    privacy: {
      pruneOlderThan: (cutoff) => watches.pruneOlderThan(cutoff) + messages.pruneOlderThan(cutoff),
      clear: () => { watches.clear(); messages.clear() },
      exportable: () => store.read(),
    },
  }
}

export interface RecordedDriving {
  driving: SessionDriver
  /** Regent's watches and sent messages, kept across a restart. */
  regentRecord: RegentRecordParts
}

/** The session driver with the record of what became of each message it sends. */
export function createRecordedDriving(
  o: Omit<Parameters<typeof createDriving>[0], 'sent' | 'chat' | 'sendPrompt' | 'pty' | 'turns'>
    & Pick<Parameters<typeof createRegentRecord>[0], 'paths' | 'proactive' | 'mayRead'>
    & { service: Pick<AppService, 'chat' | 'pty' | 'sendPrompt' | 'transcript'>; turns?: Omit<TerminalTurnSources, 'transcript'> },
): RecordedDriving {
  const { service, turns, ...rest } = o
  const { chat, pty } = service
  const transcript = (id: string): ReturnType<AppService['transcript']> => service.transcript(id)
  const regentRecord = createRegentRecord({ ...rest, chat, transcript })
  const driving = createDriving({
    ...rest, chat, pty, sendPrompt: (ptyId, text) => service.sendPrompt(ptyId, text),
    ...(turns !== undefined ? { turns: { ...turns, transcript } } : {}),
    sent: (id, text, how) => { regentRecord.messages.record(id, text, how) },
  })
  return { driving, regentRecord }
}
