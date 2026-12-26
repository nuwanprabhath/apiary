import { SLACK_FILE_HOST, SlackApiError, type SlackApi, type SlackFile, type SlackMessage } from '../../src/main/slack/slackApi'

export interface FakeSlack extends SlackApi {
  readonly channel: { id: string; name: string }
  readonly owner: string
  /**
   * The owner posts; `thread` makes it a reply. Returns its ts. `agoMs` back-dates it. `files` are
   * attached, downloadable from `files.slack.com` unless `url: null`; `subtype` as Slack sent it.
   */
  ownerSays(text: string, o?: { thread?: string; agoMs?: number; files?: FakeFile[]; subtype?: string }): string
  /** Someone else, or a bot, posts. */
  otherSays(text: string, o?: { thread?: string; user?: string; bot?: boolean }): string
  /** Every post the token made, oldest first. */
  posts(): { ts: string; thread: string | null; text: string }[]
  /** The top-level message a message belongs to (its `thread_ts`), or null for a top-level one. */
  threadOf(ts: string): string | null
  /** The reactions on messages now. */
  reactions(): { ts: string; name: string }[]
  /** Every reaction added (`+`) or removed (`-`), oldest first. */
  reactionLog(): string[]
  /** How often each method was called. */
  calls(): Record<string, number>
  /** The next call of `method` fails with this Slack error (`ratelimited` takes `retryAfterMs`). */
  failNext(method: string, code: string, retryAfterMs?: number): void
}

/** A file the owner attaches: its bytes, or `url: null` for one Slack offers no download of. */
export interface FakeFile { name: string; mimetype: string; bytes: string; url?: null }

const BOT = 'UBOT0001'

/** An in-memory Slack: one channel, one owner, the bot. Timestamps are Slack's form and strictly increasing. */
export function fakeSlack(o: { now?: () => number } = {}): FakeSlack {
  const now = o.now ?? Date.now
  const channel = { id: 'C0FAKE001', name: 'work' }
  const owner = 'UOWNER001'
  const messages: SlackMessage[] = []
  const calls: Record<string, number> = {}
  const failures = new Map<string, { code: string; retryAfterMs: number | null }[]>()
  const reactions: { ts: string; name: string }[] = []
  const reactionLog: string[] = []
  let last = 0
  const blobs = new Map<string, Uint8Array>()
  const attach = (files: FakeFile[] | undefined): SlackFile[] => (files ?? []).map((f) => {
    const id = `F${String(blobs.size + 1).padStart(8, '0')}`
    const bytes = new TextEncoder().encode(f.bytes)
    const url = f.url === null ? null : `https://${SLACK_FILE_HOST}/files-pri/T0FAKE-${id}/download/${encodeURIComponent(f.name)}`
    if (url !== null) blobs.set(url, bytes)
    return { id, name: f.name, mimetype: f.mimetype, size: bytes.byteLength, url }
  })

  const stamp = (agoMs = 0): string => {
    const micros = Math.max(last + 1, (now() - agoMs) * 1000)
    last = micros
    const seconds = Math.floor(micros / 1_000_000)
    return `${String(seconds)}.${String(Math.floor(micros % 1_000_000)).padStart(6, '0')}`
  }
  const enter = (method: string): void => {
    calls[method] = (calls[method] ?? 0) + 1
    const failure = failures.get(method)?.shift()
    if (failure !== undefined) throw new SlackApiError(failure.code, failure.retryAfterMs)
  }
  /** Slack threads are one level deep: a reply to a reply carries the top-level message's ts. */
  const rootOf = (thread: string | null): string | null => (thread === null ? null : (messages.find((p) => p.ts === thread)?.thread ?? thread))
  const add = (m: Omit<SlackMessage, 'latestReply'>): string => {
    const thread = rootOf(m.thread)
    messages.push({ ...m, thread, latestReply: null })
    if (thread !== null) {
      const parent = messages.find((p) => p.ts === thread)
      if (parent !== undefined) parent.latestReply = m.ts
    }
    return m.ts
  }
  const byTsDesc = (a: SlackMessage, b: SlackMessage): number => (a.ts < b.ts ? 1 : -1)

  return {
    channel, owner,
    close: () => {},
    open: () => {},
    ownerSays: (text, opts = {}) => add({
      ts: stamp(opts.agoMs), thread: opts.thread ?? null, user: owner, botId: null, subtype: opts.subtype ?? null, text, files: attach(opts.files),
    }),
    otherSays: (text, opts = {}) => add({
      ts: stamp(), thread: opts.thread ?? null, user: opts.user ?? 'UOTHER001', botId: opts.bot === true ? 'B0OTHER01' : null, subtype: null, text, files: [],
    }),
    threadOf: (ts) => messages.find((m) => m.ts === ts)?.thread ?? null,
    posts: () => messages.filter((m) => m.user === BOT).map((m) => ({ ts: m.ts, thread: m.thread, text: m.text })),
    reactions: () => [...reactions],
    reactionLog: () => [...reactionLog],
    calls: () => ({ ...calls }),
    failNext: (method, code, retryAfterMs) => {
      failures.set(method, [...(failures.get(method) ?? []), { code, retryAfterMs: retryAfterMs ?? null }])
    },
    authTest: async () => { enter('authTest'); return { userId: BOT, name: 'regent' } },
    findChannel: async (nameOrId) => {
      enter('findChannel')
      const wanted = nameOrId.replace(/^#/, '')
      return wanted === channel.id || wanted === channel.name ? { ...channel } : null
    },
    history: async (id, limit) => {
      enter('history')
      if (id !== channel.id) throw new SlackApiError('channel_not_found')
      return messages.filter((m) => m.thread === null).sort(byTsDesc).slice(0, limit).map((m) => ({ ...m }))
    },
    replies: async (id, thread, oldest) => {
      enter('replies')
      if (id !== channel.id) throw new SlackApiError('channel_not_found')
      return messages.filter((m) => m.thread === thread && (oldest === null || m.ts > oldest)).map((m) => ({ ...m }))
    },
    post: async (id, text, thread) => {
      enter('post')
      if (id !== channel.id) throw new SlackApiError('channel_not_found')
      return add({ ts: stamp(), thread, user: BOT, botId: 'B0REGENT1', subtype: null, text, files: [] })
    },
    deletePost: async (id, ts) => {
      enter('deletePost')
      if (id !== channel.id) throw new SlackApiError('channel_not_found')
      const i = messages.findIndex((m) => m.ts === ts)
      if (i >= 0) messages.splice(i, 1)
    },
    react: async (_id, ts, name) => {
      enter('react')
      reactionLog.push(`+${name} ${ts}`)
      if (!reactions.some((r) => r.ts === ts && r.name === name)) reactions.push({ ts, name })
    },
    download: async (url, maxBytes) => {
      enter('download')
      const bytes = blobs.get(url)
      if (bytes === undefined) throw new SlackApiError('http_404')
      if (bytes.byteLength > maxBytes) throw new SlackApiError('too_large')
      return bytes.slice()
    },
    unreact: async (_id, ts, name) => {
      enter('unreact')
      reactionLog.push(`-${name} ${ts}`)
      const i = reactions.findIndex((r) => r.ts === ts && r.name === name)
      if (i >= 0) reactions.splice(i, 1)
    },
  }
}
