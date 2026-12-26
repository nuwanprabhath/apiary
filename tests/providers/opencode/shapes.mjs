// What OpenCode says of a turn, and what it keeps of it: a replay is the kept updates, each message and call whole.
import { randomBytes } from 'node:crypto'
import { change, keep } from '../stage.mjs'

/** Unlike one another in every process: two can be on one session. */
export const newId = (prefix) => `${prefix}_${randomBytes(9).toString('hex')}`
export const said = (sessionUpdate, messageId, text) => ({ sessionUpdate, messageId, content: { type: 'text', text } })

export function shapeOf({ does, subject }) {
  return {
    run: { name: 'shell', kind: 'execute', title: subject }, edit: { name: 'edit', kind: 'edit', title: subject }, read: { name: 'read', kind: 'read', title: subject },
  }[does]
}
export const inputOf = ({ does, subject }) => (does === 'run' ? { command: subject } : { filePath: subject })
export const diffOf = ({ does, subject }) => (does === 'edit' ? [{ type: 'diff', path: subject, oldText: 'old', newText: 'new' }] : [])

const pending = (toolCallId, call, rawInput) => {
  const { name, kind } = shapeOf(call)
  return { sessionUpdate: 'tool_call', toolCallId, name, title: name, kind, status: 'pending', locations: [], rawInput }
}
function ended(toolCallId, call, result, failed) {
  const content = [...diffOf(call), { type: 'content', content: { type: 'text', text: result } }]
  return { sessionUpdate: 'tool_call_update', toolCallId, status: failed ? 'failed' : 'completed', ...(failed ? { rawOutput: { error: result } } : { content, rawOutput: { metadata: {} } }) }
}

/** Adds `update` to what is kept; the next piece of the same message goes on the one before it. */
function kept(updates, update) {
  const last = updates.at(-1)
  if (update.content?.text === undefined || last?.sessionUpdate !== update.sessionUpdate || last.messageId !== update.messageId) return [...updates, update]
  return [...updates.slice(0, -1), said(update.sessionUpdate, update.messageId, last.content.text + update.content.text)]
}

/** Says what is done on session `on()` to `send`, and writes it down as it goes, so a process that dies loses nothing. */
export function recorderOf(on, cwd, send = () => {}) {
  let message = newId('msg')
  /** The person's message this turn answers: another process may have added a turn since. */
  let prompted = null
  let thoughts = 0
  let thinking = false
  /** A call announced with its question. */
  let waiting = null
  const write = (...added) => {
    change(on(), cwd, ({ turns }) => ({ turns: turns.map((turn) => (turn.message === prompted ? { ...turn, updates: added.reduce(kept, turn.updates) } : turn)) }))
  }
  const chunk = (update) => { send(update); write(update) }
  const nextMessage = () => { message = newId('msg'); thoughts = 0; thinking = false }
  const announce = (call) => {
    const toolCallId = newId('call')
    send(pending(toolCallId, call, {}))
    return { call, toolCallId }
  }
  const end = ({ call, toolCallId }, result, failed) => {
    const done = ended(toolCallId, call, result, failed)
    send(done)
    write(pending(toolCallId, call, inputOf(call)), done)
    nextMessage()
  }
  return {
    began: (text) => {
      prompted = newId('msg')
      keep(on(), cwd, { you: text, message: prompted, updates: [] })
      nextMessage()
    },
    ended: () => {},
    say: (text) => { thinking = false; chunk(said('agent_message_chunk', message, text)) },
    think: (text) => {
      if (!thinking) thoughts += 1
      thinking = true
      chunk(said('agent_thought_chunk', `${message}:reasoning:${String(thoughts - 1)}`, text))
    },
    asked: (call) => { waiting = announce(call); return waiting.toolCallId },
    /** The call that was asked about, when it is this one. */
    tool: (call, result, failed) => {
      const { kind, title } = shapeOf(call)
      const tool = waiting?.call.subject === call.subject ? waiting : announce(call)
      waiting = null
      send({ sessionUpdate: 'tool_call_update', toolCallId: tool.toolCallId, status: 'in_progress', kind, title, locations: call.does === 'run' ? [] : [{ path: call.subject }], rawInput: inputOf(call) })
      end(tool, result, failed)
    },
    /** Ends the call whose question was refused, or was open when the turn was stopped. */
    refused: () => {
      if (waiting === null) return
      const tool = waiting
      waiting = null
      end(tool, 'Rejected', true)
    },
    /** It was allowed: a stopped turn ends it no more. */
    allowed: () => {},
  }
}

/** A conversation the test put there has only words. */
export function* replayOf({ turns }) {
  for (const { you, message, updates, agent } of turns) {
    if (you !== null) yield said('user_message_chunk', message ?? newId('msg'), you)
    yield* updates ?? [said('agent_message_chunk', newId('msg'), agent)]
  }
}

/** The turns as a fork of the session holds them: every message under an id of its own. */
export function forked(turns) {
  const ids = new Map()
  const idFor = (messageId) => {
    const [own, ...rest] = messageId.split(':')
    if (!ids.has(own)) ids.set(own, newId('msg'))
    return [ids.get(own), ...rest].join(':')
  }
  return turns.map((turn) => ({
    ...turn,
    ...(turn.message !== undefined && { message: idFor(turn.message) }),
    ...(turn.updates !== undefined && { updates: turn.updates.map((u) => (u.messageId === undefined ? u : { ...u, messageId: idFor(u.messageId) })) }),
  }))
}

/** `Look (fork #1)`, and one more for a fork of that. */
export function forkTitle(title) {
  if (title === null) return null
  const [, before, n] = /^(.+) \(fork #(\d+)\)$/.exec(title) ?? [null, title, '0']
  return `${before} (fork #${String(Number(n) + 1)})`
}
