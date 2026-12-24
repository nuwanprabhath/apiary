import type { TranscriptMessage } from './domain/transcript'
import { ASK_USER_QUESTION, summarizeQuestions } from './askQuestion'
import { teammateMessage } from './teammateMessage'
import { inputField as field } from './backgroundTasks'
import { isRecord } from './guards'
import { squash } from './text'
import { FOLLOWING_TOOL, followingBody, parseFollowingHeader, type FollowingHeader } from './playbooks/followingHeader'

/** A playbook `following` call as its row draws it; `header` is null while the result has not come back. */
export interface FollowingCall {
  /** The playbook's name: the header's once the result is in, else what the call asked for. */
  name: string
  header: FollowingHeader | null
  text: string
  timestampMs: number | null
}

/**
 * The transcript as the chat view draws it. In the session file a tool call and its result are two
 * messages; here they are paired by tool-use id, and a user message that only carried results
 * disappears into the calls it answered.
 */
export type ChatItem =
  | { kind: 'user'; key: string; text: string; images: string[]; timestampMs: number | null }
  | { kind: 'text'; key: string; text: string; timestampMs: number | null }
  | { kind: 'thinking'; key: string; uuid: string; text: string }
  | { kind: 'tool'; key: string; name: string; input: unknown; result: { content: string; isError: boolean } | null }
  | { kind: 'interrupted'; key: string }
  /** Something Claude Code itself put in the conversation as "you": a background task finishing
   *  (`<task-notification>`), a local command's output. Shown as a quiet line, never as a prompt. */
  | { kind: 'notice'; key: string; text: string; status: string | null }
  /** Another Claude session's message to this one: a subagent's report back, for one. */
  | { kind: 'peer'; key: string; from: string | null; text: string; timestampMs: number | null }
  /** Text a tool loaded into the conversation (a skill's instructions), not something you wrote. */
  | { kind: 'loaded'; key: string; name: string | null; text: string }
  /** A recurring job's prompt Claude Code fired itself. */
  | { kind: 'scheduled'; key: string; text: string }
  /** The summary Claude Code wrote in place of the conversation when it compacted. */
  | { kind: 'compact_summary'; key: string; text: string }
  /** A playbook being followed (`following` and its result). */
  | ({ kind: 'following'; key: string } & FollowingCall)

/** What Claude Code writes as your message when you stop its turn. */
export const INTERRUPTED = /^\[Request interrupted by user[^\]]*\]$/

/** The text inside `<name>…</name>`, for the fixed tag names below (never user input). */
function tag(name: string, text: string): string | null {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)
  return m?.[1]?.trim() ?? null
}

/**
 * A user message Claude Code wrote rather than you, as what the chat shows for it — or null for
 * one you wrote. `<task-notification>` is a background task reporting back; a slash command is
 * recorded as tags (`<command-name>`, `<command-args>`) and its output as `<local-command-stdout>`;
 * the caveat it adds before them is noise.
 */
function synthetic(text: string): { kind: 'notice'; text: string; status: string | null } | { kind: 'command'; text: string } | { kind: 'skip' } | null {
  if (!text.startsWith('<')) return null
  if (text.startsWith('<task-notification>')) {
    return { kind: 'notice', text: tag('summary', text) ?? 'A background task finished', status: tag('status', text) }
  }
  if (text.startsWith('<local-command-caveat>')) return { kind: 'skip' }
  if (text.startsWith('<command-name>') || text.startsWith('<command-message>')) {
    const name = tag('command-name', text)
    if (name === null) return { kind: 'skip' }
    const args = tag('command-args', text) ?? ''
    return { kind: 'command', text: args === '' ? name : `${name} ${args}` }
  }
  if (text.startsWith('<local-command-stdout>') || text.startsWith('<local-command-stderr>')) {
    const out = tag('local-command-stdout', text) ?? tag('local-command-stderr', text) ?? ''
    return out === '' ? { kind: 'skip' } : { kind: 'notice', text: out, status: null }
  }
  return null
}

/**
 * `persisted` (read from the file) followed by the `live` messages that are newer than it and it does
 * not have yet. `live` keeps a chat's newest 200 messages of the whole run, while `persisted` may hold
 * only the file's newest page (a window opened later, or one that trimmed its oldest): live messages
 * from before that page must not be appended, or they show below the newest ones. So only what follows
 * the last live message the file part has is new; with none in common, only live messages no older
 * than the file part's newest.
 */
export function mergeLive(persisted: TranscriptMessage[], live: TranscriptMessage[]): TranscriptMessage[] {
  if (live.length === 0) return persisted
  const seen = new Set(persisted.map((m) => m.uuid))
  let anchor = -1
  for (let i = live.length - 1; i >= 0; i--) if (seen.has(live[i]?.uuid ?? '')) { anchor = i; break }
  const newest = persisted.reduce<number | null>((t, m) => (m.timestampMs !== null && (t === null || m.timestampMs > t) ? m.timestampMs : t), null)
  const copies = unmatchedSayings(persisted, live)
  const fresh = (anchor >= 0
    ? live.slice(anchor + 1).filter((m) => !seen.has(m.uuid))
    : live.filter((m) => !seen.has(m.uuid) && (newest === null || m.timestampMs === null || m.timestampMs >= newest)))
    .filter((m) => !takeSaying(copies, m))
  if (fresh.length === 0) return persisted
  const after = anchor >= 0 ? persisted.findIndex((m) => m.uuid === live[anchor]?.uuid) + 1 : persisted.length
  return [...persisted.slice(0, after), ...byTime(persisted.slice(after), fresh)]
}

/** The text of a message's text blocks, as one string. */
function textOf(m: TranscriptMessage): string {
  return m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
}

/**
 * What makes two copies of one sent message the same message whatever uuid each carries: its text
 * and its timestamp. Claude stamps a message once, when it takes it from stdin, and both its replay
 * and the file's `queued_command` carry that stamp (measured on 2.1.325).
 */
function sayingOf(m: TranscriptMessage): string | null {
  if (m.role !== 'user' || m.timestampMs === null) return null
  const text = textOf(m)
  return text === '' ? null : `${String(m.timestampMs)}\n${text}`
}

/** The file's messages of yours that no live message carries by uuid, counted by `sayingOf`. */
function unmatchedSayings(persisted: TranscriptMessage[], live: TranscriptMessage[]): Map<string, number> {
  const streamed = new Set(live.map((m) => m.uuid))
  const copies = new Map<string, number>()
  for (const m of persisted) {
    const saying = streamed.has(m.uuid) ? null : sayingOf(m)
    if (saying !== null) copies.set(saying, (copies.get(saying) ?? 0) + 1)
  }
  return copies
}

/** Whether `m` is a file message's copy under another uuid; each file message is taken once, so
 *  the same text sent twice in one millisecond still shows twice. */
function takeSaying(copies: Map<string, number>, m: TranscriptMessage): boolean {
  const saying = sayingOf(m)
  const left = saying === null ? 0 : copies.get(saying) ?? 0
  if (saying === null || left === 0) return false
  copies.set(saying, left - 1)
  return true
}

/**
 * The file's messages after the last one the chat streamed, with the chat's own after them, each
 * before the first file message newer than it. Those file messages came from somewhere else: the
 * session went on in its terminal after the chat stopped, and a chat line the file never gets (a
 * local command's output, such as `/mcp`'s) stayed below everything the terminal wrote since.
 */
function byTime(file: TranscriptMessage[], chat: TranscriptMessage[]): TranscriptMessage[] {
  if (file.length === 0) return chat
  const out: TranscriptMessage[] = []
  let i = 0
  const newerThan = (f: TranscriptMessage, t: number | null): boolean => t !== null && f.timestampMs !== null && f.timestampMs > t
  for (const m of chat) {
    for (let f = file[i]; f !== undefined && !newerThan(f, m.timestampMs); f = file[i]) { out.push(f); i++ }
    out.push(m)
  }
  return [...out, ...file.slice(i)]
}

/** A line that is only an image's path, as a message with a picture is typed into a terminal. */
const TYPED_IMAGE_PATH = /^(?:\/|[A-Za-z]:\\).*\.(?:png|jpe?g|gif|webp)$/i
/** What Claude Code writes in that path's place, beside an image block (2.1.357). */
const IMAGE_MARK = /\[Image #\d+\]/g

/** Whether `m` is the sent `text` as Claude recorded it, whose images' paths became images. */
function isSent(m: TranscriptMessage, text: string): boolean {
  const recorded = textOf(m)
  if (recorded === text.trim()) return true
  const lines = text.split('\n')
  const words = lines.filter((l) => !TYPED_IMAGE_PATH.test(l.trim()))
  const images = m.blocks.filter((b) => b.type === 'image').length
  return images > 0 && images === lines.length - words.length
    && squash(recorded.replace(IMAGE_MARK, '')) === squash(words.join('\n'))
}

/** Both clocks are this machine's; this only covers a timestamp rounded down. */
const SAME_MACHINE_SLACK_MS = 1000

/**
 * The queued messages the conversation does not show yet. Claude writes a message it takes in to
 * the session file before it replays it on stdout (0.5–0.9 s before, measured on 2.1.291), so the
 * file's copy can reach the transcript while the message is still queued, and it showed twice.
 * A queued message is matched by its text to a message of yours written since it was sent, each
 * one matching at most one. `messages` is what the conversation shows (the file's and the live
 * ones, `mergeLive`), so a copy the stream brought first hides it as well.
 */
export function stillQueued<Q extends { text: string; sentAt: number }>(queued: Q[], messages: TranscriptMessage[]): Q[] {
  if (queued.length === 0) return queued
  const used = new Set<TranscriptMessage>()
  const left = queued.filter((q) => {
    const match = messages.find((m) => m.role === 'user' && !used.has(m) && m.timestampMs !== null
      && m.timestampMs >= q.sentAt - SAME_MACHINE_SLACK_MS && isSent(m, q.text))
    if (match === undefined) return true
    used.add(match)
    return false
  })
  return left.length === queued.length ? queued : left
}

/**
 * Whether the conversation has gone a whole page past `q`: every message held is newer than it, with
 * older ones left in the file. Claude takes a typed message in at its next tool result, so by then the
 * file has it, on a page that is not held, where `stillQueued` finds nothing to match.
 */
export function leftBehind(q: { sentAt: number }, messages: TranscriptMessage[], hasEarlier: boolean): boolean {
  const oldest = messages.find((m) => m.timestampMs !== null)?.timestampMs ?? null
  return hasEarlier && oldest !== null && oldest > q.sentAt
}

type ToolResult = { content: string; isError: boolean; timestampMs: number | null }

function toolResults(messages: TranscriptMessage[]): Map<string, ToolResult> {
  const results = new Map<string, ToolResult>()
  for (const m of messages) {
    for (const b of m.blocks) if (b.type === 'tool_result') results.set(b.toolUseId, { content: b.content, isError: b.isError, timestampMs: m.timestampMs })
  }
  return results
}

/** A `following` call as a row, or null when its result carries no header (a refusal such as a
 *  stale form): that one stays an ordinary tool call. */
function followingCall(input: unknown, result: ToolResult | undefined): FollowingCall | null {
  if (result === undefined) {
    const name = isRecord(input) && typeof input.name === 'string' ? input.name : ''
    return { name, header: null, text: '', timestampMs: null }
  }
  const header = parseFollowingHeader(result.content)
  if (header === null) return null
  return { name: header.name, header, text: followingBody(result.content), timestampMs: result.timestampMs }
}

/** Every playbook `following` call in `messages` that draws as a row, by its tool-use id: what the
 *  transcript view, which draws a call and its result apart, needs to draw them as one row. */
export function followingCalls(messages: TranscriptMessage[]): Map<string, FollowingCall> {
  const results = toolResults(messages)
  const calls = new Map<string, FollowingCall>()
  for (const m of messages) {
    for (const b of m.blocks) {
      if (b.type !== 'tool_use' || b.name !== FOLLOWING_TOOL) continue
      const call = followingCall(b.input, results.get(b.id))
      if (call !== null) calls.set(b.id, call)
    }
  }
  return calls
}

export function chatItems(messages: TranscriptMessage[]): ChatItem[] {
  const results = toolResults(messages)
  const items: ChatItem[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      const peer = m.blocks.find((b) => b.type === 'peer_message')
      if (peer !== undefined) { items.push({ kind: 'peer', key: m.uuid, from: peer.from, text: peer.text, timestampMs: m.timestampMs }); continue }
      const loaded = m.blocks.find((b) => b.type === 'loaded_context')
      if (loaded !== undefined) { items.push({ kind: 'loaded', key: m.uuid, name: loaded.name, text: loaded.text }); continue }
      const scheduled = m.blocks.find((b) => b.type === 'scheduled_prompt')
      if (scheduled !== undefined) { items.push({ kind: 'scheduled', key: m.uuid, text: scheduled.text }); continue }
      const summary = m.blocks.find((b) => b.type === 'compact_summary')
      if (summary !== undefined) { items.push({ kind: 'compact_summary', key: m.uuid, text: summary.text }); continue }
      const text = m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
      // A chat's live copy of a peer message is plain text until the session file is read.
      const teammate = teammateMessage(text)
      if (teammate !== null) { items.push({ kind: 'peer', key: m.uuid, ...teammate, timestampMs: m.timestampMs }); continue }
      const images = m.blocks.flatMap((b) => (b.type === 'image' ? [b.dataUrl] : []))
      const made = synthetic(text)
      if (INTERRUPTED.test(text)) items.push({ kind: 'interrupted', key: m.uuid })
      else if (made?.kind === 'notice') items.push({ kind: 'notice', key: m.uuid, text: made.text, status: made.status })
      else if (made?.kind === 'command') items.push({ kind: 'user', key: m.uuid, text: made.text, images, timestampMs: m.timestampMs })
      else if (made === null && (text !== '' || images.length > 0)) items.push({ kind: 'user', key: m.uuid, text, images, timestampMs: m.timestampMs })
      continue
    }
    m.blocks.forEach((b, i) => {
      const key = `${m.uuid}:${String(i)}`
      if (b.type === 'text' && b.text.trim() !== '') items.push({ kind: 'text', key, text: b.text, timestampMs: m.timestampMs })
      else if (b.type === 'thinking') items.push({ kind: 'thinking', key, uuid: m.uuid, text: b.text })
      else if (b.type === 'tool_use') {
        const result = results.get(b.id)
        const following = b.name === FOLLOWING_TOOL ? followingCall(b.input, result) : null
        if (following !== null) items.push({ kind: 'following', key, ...following })
        else items.push({ kind: 'tool', key, name: b.name, input: b.input, result: result === undefined ? null : { content: result.content, isError: result.isError } })
      }
    })
  }
  return items
}

/**
 * The conversation without its tool calls: every `tool_use` and `tool_result` block gone except a
 * question's and a playbook `following` call's, and a message that carried nothing else gone with it (an assistant turn that only ran
 * a command, the user-role message that only held its result). What is left is what you said and
 * what Claude said.
 * A message with no tool block is returned as is, so a memoised row keeps its identity.
 */
export function withoutToolCalls(messages: TranscriptMessage[]): TranscriptMessage[] {
  // A question to you is the conversation, not a tool's input and output: in a session running in
  // its terminal it is the only sign that Claude is waiting. A playbook being followed is how the
  // work is being done, so its row stays too.
  const kept = (name: string): boolean => name === ASK_USER_QUESTION || name === FOLLOWING_TOOL
  const keep = new Set(messages.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool_use' && kept(b.name) ? [b.id] : []))))
  const isTool = (b: TranscriptMessage['blocks'][number]): boolean =>
    (b.type === 'tool_use' && !keep.has(b.id)) || (b.type === 'tool_result' && !keep.has(b.toolUseId))
  return messages.flatMap((m) => {
    if (!m.blocks.some(isTool)) return [m]
    const blocks = m.blocks.filter((b) => !isTool(b))
    return blocks.length === 0 ? [] : [{ ...m, blocks }]
  })
}

/** What you sent in a session, newest first, for the message box's ↑/↓ history. A message sent
 *  several times in a row is one entry, as a shell's history keeps it. */
export function sentPrompts(messages: TranscriptMessage[]): string[] {
  const out: string[] = []
  for (const item of chatItems(messages)) {
    if (item.kind === 'user' && item.text !== '' && item.text !== out[0]) out.unshift(item.text)
  }
  return out
}

/** The latest message you sent, for the box that stays at the top while you scroll. */
export function lastPrompt(items: ChatItem[]): Extract<ChatItem, { kind: 'user' }> | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item?.kind === 'user') return item
  }
  return null
}

/**
 * What the line above the message box says about the latest turn: how long it took and when it
 * ended (Claude Code's `turn_duration`), and the recap it wrote, when one came after it — each
 * only if nothing you sent has come since.
 */
export function latestTurn(messages: TranscriptMessage[]): { durationMs: number | null; endedAtMs: number | null; recap: string | null } {
  let durationMs: number | null = null
  let endedAtMs: number | null = null
  let recap: string | null = null
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m === undefined) continue
    const block = m.blocks[0]
    if (block?.type === 'recap') { recap ??= block.text; continue }
    if (block?.type === 'turn_end') { durationMs = block.durationMs; endedAtMs = m.timestampMs; break }
    if (m.role === 'user' && m.blocks.some((b) => b.type === 'text' && !b.text.startsWith('<'))) break
  }
  return { durationMs, endedAtMs, recap }
}

/**
 * What a tool row says about its call: a one-line `title` beside the tool's name, and the `input`
 * shown in its IN box — the command for Bash, the path for the file tools, the pattern for a
 * search, and the whole input otherwise.
 */
export function describeTool(name: string, input: unknown): { title: string; input: string } {
  const json = (): string => {
    try { return JSON.stringify(input, null, 2) } catch { return String(input) }
  }
  const path = field(input, 'file_path') ?? field(input, 'notebook_path') ?? field(input, 'path')
  const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
  switch (name) {
    case 'Bash':
      return { title: field(input, 'description') ?? '', input: field(input, 'command') ?? json() }
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return { title: path !== null ? base(path) : '', input: path ?? json() }
    case 'Grep': case 'Glob': {
      const pattern = field(input, 'pattern') ?? ''
      return { title: pattern, input: path !== null ? `${pattern}  in ${path}` : pattern }
    }
    case 'WebFetch':
      return { title: field(input, 'url') ?? '', input: field(input, 'prompt') ?? json() }
    case 'WebSearch':
      return { title: field(input, 'query') ?? '', input: field(input, 'query') ?? json() }
    case 'Task': case 'Agent':
      return { title: field(input, 'description') ?? '', input: field(input, 'prompt') ?? json() }
    case ASK_USER_QUESTION:
      return { title: field(input, 'description') ?? '', input: summarizeQuestions(input) ?? json() }
    default:
      return { title: field(input, 'description') ?? '', input: json() }
  }
}

/** The model and effort a session runs on, as its file last recorded them. */
export interface SessionModel {
  model: string
  effort: string | null
}

/** The model of the newest assistant message that names one; Claude Code's own notices (`<synthetic>`) do not count. */
export function latestSessionModel(messages: readonly TranscriptMessage[]): SessionModel | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m === undefined || m.role !== 'assistant' || m.isSidechain || m.model === undefined || m.model.startsWith('<')) continue
    return { model: m.model, effort: m.effort ?? null }
  }
  return null
}
