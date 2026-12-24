/** Background tasks a session runs (shell commands and agents), as its file and claude's own list say. */
import type { TranscriptMessage } from './domain/transcript'

/** A tool call's string input field, or null when it is missing or empty. */
export function inputField(input: unknown, name: string): string | null {
  if (input === null || typeof input !== 'object') return null
  const v = (input as Record<string, unknown>)[name]
  return typeof v === 'string' && v !== '' ? v : null
}

const field = inputField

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
 *  to: …". A background agent's: "Async agent launched successfully.\nagentId: a4f9c2e1b (…)". A
 *  finished foreground agent's result ends with "agentId: … (use SendMessage …)" too (2.1.340), so
 *  an agentId counts only after the launch line. */
const STARTED_IN_BACKGROUND = /running in background with ID: ([A-Za-z0-9_-]+)|Async agent launched[\s\S]*?agentId: ([A-Za-z0-9_-]+)/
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
/** A foreground agent claude moved to the background on its own answers its call with this once its
 *  report is in, and writes no `<task-notification>` (2.1.336): the agent it names has ended. */
const DELIVERED_FROM = /report was delivered to you as a message from "([A-Za-z0-9_-]+)"/
/** The resume result's pin names the agent too, for a page that does not reach back to its start. */
const PINNED_NAME = /"pin":\{"id":"([A-Za-z0-9_-]+)","name":"([^"]+)"/

type PendingCall =
  | { kind: 'start'; task: Omit<BackgroundTask, 'taskId'>; requested: BackgroundTaskModel; name: string | null }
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
  /** An agent's id by the `name` its call gave it: a hand-back names the agent that way (2.1.336). */
  private readonly idsByName = new Map<string, string>()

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
          if (from !== undefined) this.end(this.idsByName.get(from) ?? from)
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
      name: field(input, 'name'),
    })
  }

  private result(toolUseId: string, content: string, isError: boolean): void {
    const delivered = DELIVERED_FROM.exec(content)?.[1]
    if (delivered !== undefined) this.end(delivered)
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
      const pinned = PINNED_NAME.exec(content)
      if (resumed !== undefined && pinned?.[1] === resumed && pinned[2] !== undefined) this.idsByName.set(pinned[2], resumed)
      return
    }
    const launch = STARTED_IN_BACKGROUND.exec(content)
    const id = launch?.[1] ?? launch?.[2]
    if (id === undefined) return
    this.started.set(id, { taskId: id, ...call.task })
    if (call.task.kind === 'agent') {
      this.requests.set(id, call.requested)
      this.agents.set(id, { taskId: id, ...call.task })
      if (call.name !== null) this.idsByName.set(call.name, id)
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
 * `tasks` less those started before `since`, when the claude running the session now started: a
 * task is its claude's child and died with it, and an earlier claude that was killed never wrote
 * its end. One with no known start is kept.
 */
export function startedSince<T extends Pick<BackgroundTask, 'startedAtMs'>>(tasks: readonly T[], since: number): T[] {
  return tasks.filter((t) => t.startedAtMs === null || t.startedAtMs >= since)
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
