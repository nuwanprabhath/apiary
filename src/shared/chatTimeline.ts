import type { TranscriptMessage } from './domain/transcript'
import { ASK_USER_QUESTION, summarizeQuestions } from './askQuestion'
import { teammateMessage } from './teammateMessage'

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

const INTERRUPTED = /^\[Request interrupted by user[^\]]*\]$/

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
      && m.timestampMs >= q.sentAt - SAME_MACHINE_SLACK_MS && textOf(m) === q.text.trim())
    if (match === undefined) return true
    used.add(match)
    return false
  })
  return left.length === queued.length ? queued : left
}

export function chatItems(messages: TranscriptMessage[]): ChatItem[] {
  const results = new Map<string, { content: string; isError: boolean }>()
  for (const m of messages) {
    for (const b of m.blocks) if (b.type === 'tool_result') results.set(b.toolUseId, { content: b.content, isError: b.isError })
  }
  const items: ChatItem[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      const peer = m.blocks.find((b) => b.type === 'peer_message')
      if (peer !== undefined) { items.push({ kind: 'peer', key: m.uuid, from: peer.from, text: peer.text, timestampMs: m.timestampMs }); continue }
      const loaded = m.blocks.find((b) => b.type === 'loaded_context')
      if (loaded !== undefined) { items.push({ kind: 'loaded', key: m.uuid, name: loaded.name, text: loaded.text }); continue }
      const scheduled = m.blocks.find((b) => b.type === 'scheduled_prompt')
      if (scheduled !== undefined) { items.push({ kind: 'scheduled', key: m.uuid, text: scheduled.text }); continue }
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
      else if (b.type === 'tool_use') items.push({ kind: 'tool', key, name: b.name, input: b.input, result: results.get(b.id) ?? null })
    })
  }
  return items
}

/**
 * The conversation without its tool calls: every `tool_use` and `tool_result` block gone, and a
 * message that carried nothing else gone with it (an assistant turn that only ran a command, the
 * user-role message that only held its result). What is left is what you said and what Claude said.
 * A message with no tool block is returned as is, so a memoised row keeps its identity.
 */
export function withoutToolCalls(messages: TranscriptMessage[]): TranscriptMessage[] {
  const isTool = (b: TranscriptMessage['blocks'][number]): boolean => b.type === 'tool_use' || b.type === 'tool_result'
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

export interface BackgroundTask {
  taskId: string
  description: string
  /** A shell command (`Bash`) or a subagent (`Agent`/`Task`). */
  kind: 'shell' | 'agent'
  /** The command a shell task runs; null for an agent, or when the stream did not say. */
  command: string | null
  /** When the call that started it was written; null when not known. */
  startedAtMs: number | null
}

/** The model and effort a background agent runs on, as main read them from the agent's own
 *  transcript; each null when not known (never a guess). */
export interface BackgroundTaskModel {
  model: string | null
  effort: string | null
}

/** The end of a background task's output, as main read it: its last lines (a shell's output, an
 *  agent's latest steps), or not available (no file the session names, or one main will not read). */
export interface BackgroundTaskOutput {
  available: boolean
  lines: string[]
}

/** A shell's result: "Command running in background with ID: bluctp9gs. Output is being written
 *  to: …". A background agent's: "Async agent launched successfully.\nagentId: a4f9c2e1b (…)". */
const STARTED_IN_BACKGROUND = /(?:running in background with ID|agentId): ([A-Za-z0-9_-]+)/
/** Where the task writes, as the same result says ("Output is being written to:" for a shell,
 *  "output_file:" for an agent). */
const OUTPUT_FILE = /(?:Output is being written to|output_file): (\S+?\.output)\b/
/** The tools that stop a task: `TaskStop` (`task_id`), and `KillShell` (`shell_id`) before it. A
 *  stopped task gets no `<task-notification>`, so its successful result is what ends it. */
const STOP_TOOLS: Partial<Record<string, string>> = { TaskStop: 'task_id', KillShell: 'shell_id' }

/** `SendMessage` to an agent that had finished starts it again: its result says
 *  `"resumedAgentId":"a22ca9454f6eb698e"` (2.1.289–2.1.334), and the run ends with a fresh notification. */
/** An agent's final report, delivered as a message. Before 2.1.334 a resumed run ended with only this. */
const HAND_BACK = '[Subagent hand-back]'
const AGENT_MESSAGE_FROM = /<agent-message from="([A-Za-z0-9_-]+)">/
const RESUMED_AGENT = /"resumedAgentId":"([A-Za-z0-9_-]+)"/

type PendingCall =
  | { kind: 'start'; task: Omit<BackgroundTask, 'taskId'>; requested: BackgroundTaskModel }
  | { kind: 'stop'; taskId: string }
  | { kind: 'resume'; summary: string | null; atMs: number | null }

/**
 * Folds messages into the background tasks still running, a batch at a time. A call and its
 * result can fall in different batches, so a call waits here until its result arrives. A task ends
 * with its `<task-notification>`, or with a stop call (`TaskStop`) whose result is not an error.
 */
/** The task ids a `<task-notification>` names. */
export function taskNotificationIds(text: string): string[] {
  return [...text.matchAll(/<task-id>([^<]+)<\/task-id>/g)].map((m) => (m[1] ?? '').trim())
}

export class BackgroundTaskTally {
  private readonly calls = new Map<string, PendingCall>()
  private readonly started = new Map<string, BackgroundTask>()
  /** Every agent ever started, kept after it ends so a resume can list it again as it was. */
  private readonly agents = new Map<string, BackgroundTask>()
  /** Each task's output file as its start result named it, kept after the task ends. */
  private readonly outputs = new Map<string, { path: string; kind: BackgroundTask['kind'] }>()
  /** The model and effort the call that started each agent asked for (null when it set none). */
  private readonly requests = new Map<string, BackgroundTaskModel>()
  /** Every task the file records as over: its notification, or a stop that worked. */
  private readonly over = new Set<string>()
  /** The agents started again by `SendMessage`, since the file began. */
  private readonly resumed = new Set<string>()

  add(messages: TranscriptMessage[]): void {
    for (const m of messages) {
      for (const b of m.blocks) {
        if (b.type === 'tool_use') this.call(b.id, b.name, b.input, m.timestampMs)
        else if (b.type === 'tool_result') this.result(b.toolUseId, b.content, b.isError)
        else if (b.type === 'task_ended') for (const id of b.taskIds) this.end(id)
        else if (b.type === 'text' && b.text.startsWith('<task-notification>')) {
          for (const id of taskNotificationIds(b.text)) this.end(id)
        } else if (b.type === 'text' && b.text.includes(HAND_BACK)) {
          const from = AGENT_MESSAGE_FROM.exec(b.text)?.[1]
          if (from !== undefined) this.end(from)
        }
      }
    }
  }

  private end(taskId: string): void {
    this.started.delete(taskId)
    this.over.add(taskId)
  }

  private call(id: string, name: string, input: unknown, timestampMs: number | null): void {
    const stopField = STOP_TOOLS[name]
    if (stopField !== undefined) {
      const taskId = field(input, stopField)
      if (taskId !== null) this.calls.set(id, { kind: 'stop', taskId })
      return
    }
    if (name === 'SendMessage') {
      this.calls.set(id, { kind: 'resume', summary: field(input, 'summary'), atMs: timestampMs })
      return
    }
    if (input === null || typeof input !== 'object') return
    const kind = name === 'Agent' || name === 'Task' ? 'agent' : 'shell'
    // Claude Code puts an agent in the background on its own, with no `run_in_background` (2.1.326):
    // an agent call waits for its result, which says "Async agent launched" when it went there.
    if (kind === 'shell' && (input as Record<string, unknown>).run_in_background !== true) return
    const command = field(input, 'command')
    this.calls.set(id, {
      kind: 'start',
      task: { description: field(input, 'description') ?? command ?? name, kind, command, startedAtMs: timestampMs },
      requested: { model: field(input, 'model'), effort: field(input, 'effort') },
    })
  }

  private result(toolUseId: string, content: string, isError: boolean): void {
    const call = this.calls.get(toolUseId)
    if (call === undefined) return
    this.calls.delete(toolUseId)
    if (call.kind === 'stop') {
      if (!isError) this.end(call.taskId)
      return
    }
    if (call.kind === 'resume') {
      const resumed = isError ? undefined : RESUMED_AGENT.exec(content)?.[1]
      if (resumed !== undefined) this.resume(resumed, call.summary, call.atMs)
      return
    }
    const id = STARTED_IN_BACKGROUND.exec(content)?.[1]
    if (id === undefined) return
    this.started.set(id, { taskId: id, ...call.task })
    if (call.task.kind === 'agent') {
      this.requests.set(id, call.requested)
      this.agents.set(id, { taskId: id, ...call.task })
    }
    const output = OUTPUT_FILE.exec(content)?.[1]
    if (output !== undefined) this.outputs.set(id, { path: output, kind: call.task.kind })
  }

  private resume(taskId: string, summary: string | null, atMs: number | null): void {
    const before = this.agents.get(taskId)
    const task: BackgroundTask = { taskId, description: before?.description ?? summary ?? 'Agent', kind: 'agent', command: null, startedAtMs: atMs ?? before?.startedAtMs ?? null }
    this.over.delete(taskId)
    this.resumed.add(taskId)
    this.started.set(taskId, task)
  }

  tasks(): BackgroundTask[] {
    return [...this.started.values()]
  }

  /** The running agents a `SendMessage` started again, which claude's own list may not carry. */
  resumedTasks(): BackgroundTask[] {
    return this.tasks().filter((t) => this.resumed.has(t.taskId))
  }

  /** The tasks the file records as over, whether or not their start was read. */
  ended(): ReadonlySet<string> {
    return this.over
  }

  /** What the call that started this agent asked for; null for a shell task or an unknown one. */
  requestedModel(taskId: string): BackgroundTaskModel | null {
    return this.requests.get(taskId) ?? null
  }

  /** The output file the task's start result named, as written there; main confines it before reading. */
  outputFile(taskId: string): { path: string; kind: BackgroundTask['kind'] } | null {
    return this.outputs.get(taskId) ?? null
  }
}

/**
 * The background tasks still running, as far as the session file says: a call made with
 * `run_in_background` whose result names the task, with no `<task-notification>` for that task
 * since. A task that ended with its process is reported too — Claude Code writes one notification
 * for all of them ("didn't finish before the previous session ended") when the session resumes —
 * but one that ended while nothing was running stays listed until then, so callers only ask while
 * the session's claude is running.
 */
export function runningBackgroundTasks(messages: TranscriptMessage[]): BackgroundTask[] {
  const tally = new BackgroundTaskTally()
  tally.add(messages)
  return tally.tasks()
}

/**
 * claude's own list of running tasks (a chat's `background_tasks_changed`), with what the session
 * file knows about each (the command, when its call was made), less any task the file records as
 * over. A resumed claude (2.1.328) listed two tasks whose notifications the file already held, and
 * answered its own TaskStop for them with "No task found", so its list alone kept them running.
 */
export function withFileDetails(
  running: BackgroundTask[], fromFile: BackgroundTask[], ended: ReadonlySet<string> = new Set(), resumed: BackgroundTask[] = [],
): BackgroundTask[] {
  const live = running.filter((t) => !ended.has(t.taskId))
  const detailed = fromFile.length === 0 ? live : live.map((t) => {
    const f = fromFile.find((x) => x.taskId === t.taskId)
    return f === undefined ? t : { ...t, command: f.command ?? t.command, startedAtMs: f.startedAtMs ?? t.startedAtMs }
  })
  return [...detailed, ...resumed.filter((r) => !detailed.some((t) => t.taskId === r.taskId))]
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

function field(input: unknown, name: string): string | null {
  if (input === null || typeof input !== 'object') return null
  const v = (input as Record<string, unknown>)[name]
  return typeof v === 'string' && v !== '' ? v : null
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
