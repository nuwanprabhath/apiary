import { emptyChatState, sentByRegent, type ChatState } from '@shared/domain/chat'
import type { SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { AloneWatches } from '../../src/main/desk/aloneWatches'
import { RegentRecordStore } from '../../src/main/desk/regentRecordStore'
import { SentMessages } from '../../src/main/desk/sentMessages'

let ids = 0

/** A user prompt as the transcript reader gives it. */
export const prompt = (text: string, at: number | null): TranscriptMessage =>
  ({ uuid: `p${String(++ids)}`, role: 'user', timestampMs: at, isSidechain: false, blocks: [{ type: 'text', text }] })

/** Regent's kept watches and messages over `file`, with chats, terminals and transcripts the test plays. A second one over the same file is a restart. */
export function recordWorld(o: { file: string; now: () => number; titleOf?: (id: string) => string | null; mayRead?: (id: string) => boolean }) {
  const states = new Map<SessionId, ChatState>()
  const listeners = new Set<(s: ChatState) => void>()
  /** Each session with a terminal, and whether its claude is mid-turn. */
  const terminals = new Map<SessionId, { busy: boolean }>()
  const transcripts = new Map<string, TranscriptMessage[]>()
  const looks = new Set<() => void>()
  let changes = 0
  const store = new RegentRecordStore(o.file)
  const watches = new AloneWatches(store, o.now)
  const messages = new SentMessages({
    store, now: o.now, titleOf: o.titleOf ?? ((id) => `title ${id.slice(0, 2)}`), changed: () => { changes += 1 }, mayRead: o.mayRead ?? (() => true),
    chat: {
      onState: (l) => { listeners.add(l); return () => { listeners.delete(l) } },
      state: (id) => states.get(id) ?? null,
      terminalsOf: (id) => (terminals.has(id) ? [id] : []),
      terminalBusy: async (id) => ({ busy: terminals.get(id)?.busy ?? false }),
    },
    transcript: async (id) => {
      const found = transcripts.get(id)
      if (found === undefined) throw new Error('no transcript')
      return { messages: found }
    },
    every: (fn) => { looks.add(fn); return () => { looks.delete(fn) } },
  })
  const chatIs = (id: SessionId, patch: Partial<ChatState>): void => {
    const next: ChatState = { ...(states.get(id) ?? { ...emptyChatState(id), status: 'idle' }), ...patch }
    states.set(id, next)
    for (const l of [...listeners]) l(next)
  }
  return {
    file: o.file, store, record: { watches, messages }, terminals, transcripts, chatIs,
    /** The session moved on to `to` in the same chat (`/clear`). */
    cleared: (from: SessionId, to: SessionId, patch: Partial<ChatState> = {}): void => {
      const was = states.get(from) ?? emptyChatState(from)
      states.delete(from)
      states.set(to, { ...was, sessionId: to, previousSessionId: from })
      chatIs(to, patch)
    },
    /** Sends as the driver does: the message joins the chat's queue, then its outcome is recorded. */
    send: (id: SessionId, text: string): void => {
      const queued = states.get(id)?.queued ?? []
      chatIs(id, { status: 'busy', queued: [...queued, { id: `q${String(++ids)}`, text: sentByRegent(text), sentAt: o.now() }] })
      messages.record(id, text, queued.length > 0 ? 'queued' : 'sent')
    },
    /** Claude takes in everything that waits. */
    takesIn: (id: SessionId): void => { chatIs(id, { status: 'busy', queued: [] }) },
    look: async (): Promise<void> => { for (const l of [...looks]) l(); for (let i = 0; i < 30; i++) await Promise.resolve() },
    looking: () => looks.size,
    changes: () => changes,
  }
}
