import { isRecord } from '@shared/guards'

/** A file attached to a message. `url` is null when Slack offers no download (a file from another service, or hidden). */
export interface SlackFile {
  id: string
  name: string
  mimetype: string
  /** Bytes, as Slack reports them; 0 when it does not say. */
  size: number
  url: string | null
}

export interface SlackMessage {
  ts: string
  /** The parent's ts for a reply; null for a top-level message. */
  thread: string | null
  user: string | null
  botId: string | null
  subtype: string | null
  text: string
  /** On a thread parent: the ts of its newest reply. */
  latestReply: string | null
  files: SlackFile[]
}

export interface SlackApi {
  authTest(): Promise<{ userId: string; name: string }>
  findChannel(nameOrId: string): Promise<{ id: string; name: string } | null>
  history(channel: string, limit: number): Promise<SlackMessage[]>
  replies(channel: string, thread: string, oldest: string | null): Promise<SlackMessage[]>
  /** Resolves with the new message's ts. */
  post(channel: string, text: string, thread: string | null): Promise<string>
  /** Removes a message the bot posted; one already gone is not an error. */
  deletePost(channel: string, ts: string): Promise<void>
  /** Already there is not an error. */
  react(channel: string, ts: string, name: string): Promise<void>
  /** Not there is not an error. */
  unreact(channel: string, ts: string, name: string): Promise<void>
  /**
   * A file's bytes, read with the token. Only from `SLACK_FILE_HOST`, so the token goes nowhere else.
   * `too_large` past `maxBytes`; `missing_scope` (needed `files:read`) when Slack answers with its
   * sign-in page instead of the file.
   */
  download(url: string, maxBytes: number): Promise<Uint8Array>
  /** Aborts what is outstanding and refuses new calls, both with the code `stopped`, until `open`. */
  close(): void
  open(): void
}

/** How long Slack has to answer a call, and to send a file. */
const REQUEST_LIMIT_MS = 30_000
const DOWNLOAD_LIMIT_MS = 2 * 60_000

/** The one host `download` sends the token to. */
export const SLACK_FILE_HOST = 'files.slack.com'

/** A Slack error: `code` is Slack's own (`not_in_channel`), `network`, `stopped` or `http_<status>`. */
export class SlackApiError extends Error {
  readonly code: string
  readonly retryAfterMs: number | null
  /** Slack's `needed` scope for `missing_scope`. */
  readonly needed: string | null

  constructor(code: string, retryAfterMs: number | null = null, needed: string | null = null) {
    super(`Slack: ${code}`)
    this.name = 'SlackApiError'
    this.code = code
    this.retryAfterMs = retryAfterMs
    this.needed = needed
  }
}

/** One sentence a person can act on. `channel` and `bot` name what the sentence is about. */
export function describeSlackError(error: unknown, about: { channel?: string | null; bot?: string | null } = {}): string {
  if (!(error instanceof SlackApiError)) return 'Slack did not answer as expected.'
  switch (error.code) {
    case 'invalid_auth': case 'token_revoked': case 'account_inactive': case 'not_authed': return 'Slack refused the token.'
    case 'not_in_channel': case 'channel_not_found': {
      const channel = about.channel === undefined || about.channel === null ? 'the channel' : `#${about.channel}`
      return `The bot is not in ${channel}. Invite it with /invite @${about.bot ?? 'regent'}.`
    }
    case 'missing_scope': return error.needed === null ? 'The Slack app is missing a permission (scope).' : `The Slack app is missing the ${error.needed} scope.`
    case 'keychain_unavailable': return 'The Slack token could not be read from the keychain. If the keyring of the machine Apiary runs on is locked, run `apiary --background` in a terminal there.'
    case 'network': return 'Could not reach Slack.'
    case 'stopped': return 'Apiary stopped the Slack connection.'
    case 'too_large': return 'The file is larger than Apiary takes.'
    case 'not_slack_file': return 'The file is not stored in Slack.'
    case 'cant_delete_message': return 'Slack would not let the bot delete that message.'
    case 'ratelimited': return 'Slack is rate limiting this app; waiting.'
    default: return `Slack answered with an error (${error.code}).`
  }
}

interface ApiOptions { fetch: typeof fetch; baseUrl: string; token: () => Promise<string | null> }

const stringOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function parseAttachedFile(raw: unknown): SlackFile | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null
  return {
    id: raw.id,
    name: stringOrNull(raw.name) ?? stringOrNull(raw.title) ?? raw.id,
    mimetype: stringOrNull(raw.mimetype) ?? 'application/octet-stream',
    size: typeof raw.size === 'number' && raw.size >= 0 ? raw.size : 0,
    url: stringOrNull(raw.url_private_download) ?? stringOrNull(raw.url_private),
  }
}

function parseSlackMessage(raw: unknown): SlackMessage | null {
  if (!isRecord(raw) || typeof raw.ts !== 'string') return null
  const parent = stringOrNull(raw.thread_ts)
  return {
    ts: raw.ts,
    thread: parent !== null && parent !== raw.ts ? parent : null,
    user: stringOrNull(raw.user),
    botId: stringOrNull(raw.bot_id),
    subtype: stringOrNull(raw.subtype),
    text: stringOrNull(raw.text) ?? '',
    latestReply: stringOrNull(raw.latest_reply),
    files: (Array.isArray(raw.files) ? raw.files : []).flatMap((f: unknown) => { const x = parseAttachedFile(f); return x === null ? [] : [x] }),
  }
}

/** A reaction call whose wanted state already holds (`already_reacted`, `no_reaction`) succeeded. */
async function settled(call: Promise<unknown>, alreadyCode: string): Promise<void> {
  try {
    await call
  } catch (e) {
    if (!(e instanceof SlackApiError && e.code === alreadyCode)) throw e
  }
}

/**
 * `work` under a signal that ends after `limitMs` or when `stop` does. A request cut off by either fails as
 * `stopped` or `network`, whatever the fetch or the body read threw.
 */
async function bounded<T>(limitMs: number, stop: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (stop.aborted) throw new SlackApiError('stopped')
  const request = new AbortController()
  const abort = (): void => { request.abort() }
  stop.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, limitMs)
  try {
    return await work(request.signal)
  } catch (e) {
    if (!request.signal.aborted) throw e
    throw new SlackApiError(stop.aborted ? 'stopped' : 'network')
  } finally {
    clearTimeout(timer)
    stop.removeEventListener('abort', abort)
  }
}

export function createSlackApi(o: ApiOptions): SlackApi {
  let closing = new AbortController()

  async function call(method: string, params: Record<string, string>): Promise<Record<string, unknown>> {
    const token = await o.token()
    if (token === null) throw new SlackApiError('not_authed')
    return bounded(REQUEST_LIMIT_MS, closing.signal, (signal) => send(method, params, token, signal))
  }

  async function send(method: string, params: Record<string, string>, token: string, signal: AbortSignal): Promise<Record<string, unknown>> {
    let response: Response
    try {
      response = await o.fetch(`${o.baseUrl}/${method}`, {
        method: 'POST',
        signal,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: new URLSearchParams(params).toString(),
      })
    } catch {
      throw new SlackApiError('network')
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'))
      throw new SlackApiError('ratelimited', (Number.isFinite(seconds) && seconds > 0 ? seconds : 30) * 1000)
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new SlackApiError(`http_${String(response.status)}`)
    }
    if (!isRecord(body)) throw new SlackApiError(`http_${String(response.status)}`)
    if (body.ok !== true) throw new SlackApiError(stringOrNull(body.error) ?? 'unknown', null, stringOrNull(body.needed))
    return body
  }

  async function read(url: string, maxBytes: number, token: string, signal: AbortSignal): Promise<Uint8Array> {
    let response: Response
    try {
      response = await o.fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal })
    } catch {
      throw new SlackApiError('network')
    }
    if (!response.ok) throw new SlackApiError(`http_${String(response.status)}`)
    // Without `files:read`, Slack answers a file link with its sign-in page, not an error.
    if ((response.headers.get('Content-Type') ?? '').startsWith('text/html')) throw new SlackApiError('missing_scope', null, 'files:read')
    if (Number(response.headers.get('Content-Length') ?? 0) > maxBytes) throw new SlackApiError('too_large')
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) throw new SlackApiError('too_large')
    return bytes
  }

  const messages = (body: Record<string, unknown>): SlackMessage[] =>
    (Array.isArray(body.messages) ? body.messages : []).flatMap((m: unknown) => { const x = parseSlackMessage(m); return x === null ? [] : [x] })

  return {
    async authTest() {
      const body = await call('auth.test', {})
      return { userId: stringOrNull(body.user_id) ?? '', name: stringOrNull(body.user) ?? '' }
    },
    async findChannel(nameOrId) {
      const wanted = nameOrId.replace(/^#/, '')
      let cursor = ''
      for (let page = 0; page < 50; page++) {
        const body = await call('conversations.list', {
          types: 'public_channel,private_channel', exclude_archived: 'true', limit: '200', ...(cursor === '' ? {} : { cursor }),
        })
        for (const c of Array.isArray(body.channels) ? body.channels : []) {
          if (isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string' && (c.id === wanted || c.name === wanted)) return { id: c.id, name: c.name }
        }
        cursor = isRecord(body.response_metadata) ? stringOrNull(body.response_metadata.next_cursor) ?? '' : ''
        if (cursor === '') return null
      }
      return null
    },
    async history(channel, limit) {
      return messages(await call('conversations.history', { channel, limit: String(limit) }))
    },
    async replies(channel, thread, oldest) {
      const body = await call('conversations.replies', { channel, ts: thread, limit: '200', ...(oldest === null ? {} : { oldest }) })
      return messages(body).filter((m) => m.ts !== thread)
    },
    async post(channel, text, thread) {
      const body = await call('chat.postMessage', { channel, text, ...(thread === null ? {} : { thread_ts: thread }) })
      const ts = stringOrNull(body.ts)
      if (ts === null) throw new SlackApiError('no_ts')
      return ts
    },
    async deletePost(channel, ts) {
      await settled(call('chat.delete', { channel, ts }), 'message_not_found')
    },
    async react(channel, ts, name) {
      await settled(call('reactions.add', { channel, timestamp: ts, name }), 'already_reacted')
    },
    async unreact(channel, ts, name) {
      await settled(call('reactions.remove', { channel, timestamp: ts, name }), 'no_reaction')
    },
    async download(url, maxBytes) {
      let host: string
      try { host = new URL(url).hostname } catch { throw new SlackApiError('not_slack_file') }
      if (host !== SLACK_FILE_HOST || !url.startsWith('https://')) throw new SlackApiError('not_slack_file')
      const token = await o.token()
      if (token === null) throw new SlackApiError('not_authed')
      return bounded(DOWNLOAD_LIMIT_MS, closing.signal, (signal) => read(url, maxBytes, token, signal))
    },
    close() { closing.abort() },
    open() { if (closing.signal.aborted) closing = new AbortController() },
  }
}
