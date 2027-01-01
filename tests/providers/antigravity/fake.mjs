#!/usr/bin/env node
// `agy` acting neutral steps. The shapes are those recorded in tests/fixtures/agy, and what it refuses is in
// tests/fixtures/fake-agy-rules.mjs, shared with the stand-in that replays those recordings.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { answerProblem, offeredBy, refusal, wayOf } from '../../fixtures/fake-agy-rules.mjs'
import { answer, behaviour, change, complain, conversation, conversations, heard, keep, lost, newTurn, sayVersion, started } from '../stage.mjs'
import { takeTerminal } from '../terminal.mjs'

const VERSION = behaviour.version ?? '1.6.3'
const recorded = (name) => readFileSync(new URL(`../../fixtures/agy/${name}`, import.meta.url), 'utf8')
const RECORDING = recorded('acp-permission-allow-deny-command.jsonl').split('\n').filter(Boolean).map((line) => JSON.parse(line))
const resultWith = (field) => RECORDING.find((e) => e.msg.result?.[field] !== undefined).msg.result
const MODES = { default: 'manual', 'accept-edits': 'acceptEdits', auto: 'auto', plan: 'plan' }
const DENIED = 'permission check failed: user denied permission. Do not attempt to circumvent this denial.'

/** A tool call in agy's own names, as recorded. */
function callOf({ does, subject }) {
  const toolCallId = `call_${randomUUID()}`
  const shapes = {
    run: { name: 'run_command', kind: 'execute', title: subject, args: { CommandLine: subject, WaitMsBeforeAsync: 5000 } },
    read: { name: 'read_file', kind: 'read', title: `File ${subject}`, args: { Path: subject } },
    edit: { name: 'edit_file', kind: 'edit', title: `File ${subject}`, args: { Path: subject, Target: 'old', Replacement: 'new' } },
  }
  return { toolCallId, ...shapes[does], rawInput: shapes[does].args }
}

function finished(call, result, failed) {
  if (call.kind === 'execute') return { ...call, status: 'completed', rawOutput: { output: result, exit_code: failed ? 1 : 0 } }
  return { ...call, status: failed ? 'failed' : 'completed', rawOutput: result }
}

/** What a conversation keeps of each turn: the message, and agy's updates as they were sent. Written as it goes. */
function recorderOf(on, send = () => {}) {
  let message = 0
  let waiting = null
  const say = (update) => { change(on(), process.cwd(), ({ turns }) => ({ turns: [...turns.slice(0, -1), { ...turns.at(-1), updates: [...turns.at(-1).updates, update] }] })) }
  const chunk = (sessionUpdate, text) => {
    const update = { sessionUpdate, messageId: `step-${String(message)}`, content: { type: 'text', text } }
    send(update)
    say(update)
  }
  return {
    began: (text) => { message += 1; keep(on(), process.cwd(), { you: text, updates: [] }) },
    ended: () => {},
    say: (text) => { chunk('agent_message_chunk', text) },
    think: (text) => { chunk('agent_thought_chunk', text) },
    asked: (call) => {
      waiting = { does: call, call: callOf(call) }
      send({ sessionUpdate: 'tool_call', ...waiting.call, status: 'in_progress' })
      return waiting.call
    },
    /** The call that was asked about, when it is this one. */
    tool: (does, result, failed) => {
      const same = waiting !== null && waiting.does.subject === does.subject ? waiting.call : null
      const call = same ?? callOf(does)
      waiting = null
      message += 1
      if (same === null) send({ sessionUpdate: 'tool_call', ...call, status: 'in_progress' })
      const done = finished(call, result, failed)
      send({ sessionUpdate: 'tool_call_update', ...done })
      say({ sessionUpdate: 'tool_call', ...done })
    },
    refused: () => {
      const { call } = waiting
      waiting = null
      message += 1
      const done = { ...call, status: 'failed', rawOutput: DENIED }
      send({ sessionUpdate: 'tool_call_update', ...done })
      say({ sessionUpdate: 'tool_call', ...done })
    },
  }
}

function resetsIn(ms) {
  const s = Math.round(ms / 1000)
  return `${String(Math.floor(s / 3600))}h${String(Math.floor(s / 60) % 60)}m${String(s % 60)}s`
}

function speakAcp() {
  let session = null
  let turn = null
  let asked = 0
  /** Prompts of the turn under way that have not been answered. */
  const open = []
  const joining = []
  const questions = new Map()
  /** Set by the person, by option. */
  const chosen = {}
  const agy = {
    initialized: false,
    offers: offeredBy(RECORDING),
    isOpen: (id) => id === session,
    isKept: (id) => conversation(id) !== null,
  }

  const out = (msg) => { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`) }
  const update = (u, sessionId = session) => { out({ method: 'session/update', params: { sessionId, update: u } }) }
  const recorder = recorderOf(() => session, update)
  const settle = (result) => { for (const id of open.splice(0)) out({ id, result }) }

  const request = (method, params) => new Promise((resolve) => {
    asked += 1
    const msg = { id: String(asked), method, params: { sessionId: session, ...params } }
    questions.set(msg.id, { msg, resolve })
    out(msg)
  })

  const actor = {
    ...recorder,
    ask: async (call, always) => {
      const toolCall = { sessionUpdate: 'tool_call', ...recorder.asked(call), status: 'pending' }
      const options = [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        ...(always ? [{ optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' }] : []),
        { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
      ]
      const { outcome } = await request('session/request_permission', { toolCall, options })
      if (outcome.optionId === 'deny') recorder.refused()
      return { allow: 'allow', 'allow-always': 'always', deny: 'deny' }[outcome.optionId]
    },
    question: async ({ text, choices }) => {
      const oneOf = choices.map((title, i) => ({ const: String(i + 1), title }))
      const { action, content } = await request('elicitation/create', {
        toolCallId: `call_${randomUUID()}`, mode: 'form', message: 'The agent has a question.',
        requestedSchema: { type: 'object', properties: {
          q1: { type: 'string', title: text, oneOf },
          q1_other: { type: 'string', title: 'Other', description: `Optional free-form answer to: ${text}` },
        } },
      })
      return action === 'accept' ? content.q1_other ?? oneOf.find((o) => o.const === content.q1)?.title : action
    },
    unknown: () => { update({ sessionUpdate: 'an_update_apiary_never_heard_of', anything: { at: 'all' } }) },
  }

  const actTurn = async (text) => {
    const mine = newTurn()
    turn = mine
    let next = text
    let ended
    do {
      heard({ kind: 'prompt', text: next })
      recorder.began(next)
      ended = await answer(next, actor, mine)
      next = ended.end === 'done' ? joining.shift() : undefined
    } while (next !== undefined)
    joining.length = 0
    turn = null
    if (ended.end === 'signed-out') {
      for (const id of open.splice(0)) out({ id, error: { code: -32000, message: 'Authentication required' } })
      return
    }
    // agy says a limit in words of its own, and ends the turn as any other.
    if (ended.end === 'limit') actor.say(`\n⚠ Individual quota reached.${ended.resetsAtMs === null ? '' : ` Resets in ${resetsIn(ended.resetsAtMs - Date.now())}.`}\n`)
    settle({ stopReason: { stopped: 'cancelled', unknown: 'evaporated' }[ended.end] ?? 'end_turn' })
  }

  const calls = {
    initialize: () => {
      agy.initialized = true
      return { ...resultWith('agentCapabilities'), agentInfo: { name: 'Antigravity ACP Server', version: VERSION } }
    },
    'session/new': () => {
      session = randomUUID()
      keep(session, process.cwd())
      heard({ kind: 'open', conversation: session, fresh: true })
      return { ...resultWith('modes'), sessionId: session }
    },
    'session/load': ({ sessionId }) => {
      if (surface === 'chat') heard({ kind: 'open', conversation: sessionId, fresh: false })
      session = sessionId
      const { turns, title } = conversation(sessionId)
      for (const { you, updates, agent } of turns) {
        update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: you } })
        for (const u of updates ?? [{ sessionUpdate: 'agent_message_chunk', messageId: randomUUID(), content: { type: 'text', text: agent } }]) update(u)
      }
      if (title !== null) update({ sessionUpdate: 'session_info_update', title })
      return { ...resultWith('modes'), sessionId }
    },
    'session/list': () => ({ sessions: conversations().map(({ id, cwd, title, updatedAtMs }) => ({ sessionId: id, cwd, title: title ?? '', updatedAt: new Date(updatedAtMs).toISOString() })) }),
    'session/set_mode': ({ modeId }) => { heard({ kind: 'mode', mode: MODES[modeId] }); return {} },
    'session/set_config_option': ({ configId, value }) => {
      if (configId === 'mode') heard({ kind: 'mode', mode: MODES[value] })
      else heard(configId === 'model' ? { kind: 'model', model: value } : { kind: 'effort', effort: value })
      chosen[configId] = value
      const { configOptions } = resultWith('modes')
      return { configOptions: configOptions.map((o) => ({ ...o, currentValue: chosen[o.id] ?? o.currentValue })) }
    },
  }

  const hear = (msg) => {
    const { id, method, params = {} } = msg
    if (method === undefined) {
      const question = questions.get(id)
      if (question === undefined) { complain('an answer to a question that was not asked', msg); return }
      questions.delete(id)
      const problem = answerProblem(question.msg, msg)
      if (problem !== null) complain(problem, msg)
      // A cancelled question waits for the `session/cancel` behind it.
      else if (wayOf(question.msg, msg.result) !== 'stop') question.resolve(msg.result)
      return
    }
    const no = refusal(msg, agy)
    if (no !== null) {
      if (method !== 'session/load' || !lost(params.sessionId)) complain(no.why, msg)
      if (id !== undefined) out({ id, error: { code: no.code, message: no.why } })
      return
    }
    if (method === 'session/prompt') {
      const text = params.prompt.map((b) => b.text ?? '').join('')
      if (turn === null && questions.size > 0) complain('a question of the last turn was never answered', msg)
      // One sent mid-turn joins it: the prompt before it is answered at once, and the turn ends with the last.
      if (turn !== null) { settle({ stopReason: 'end_turn' }); joining.push(text) }
      open.push(id)
      if (turn === null) void actTurn(text)
    } else if (method === 'session/cancel') {
      heard({ kind: 'stop' })
      if (turn === null) complain('nothing to stop', msg)
      turn?.stop()
    } else if (!behaviour.silent) out({ id, result: calls[method](params) })
  }

  createInterface({ input: process.stdin }).on('line', (line) => { hear(JSON.parse(line)) }).on('close', () => { if (!behaviour.ignoresStop) process.exit(0) })
}

function drawTerminal(resumed) {
  const parts = recorded('terminal-idle-working-permission.txt').split(/^=== /m).filter(Boolean)
  const screen = (name) => parts.find((part) => part.startsWith(`work/${name} `)).split('\n').slice(1).join('\n')
  let id = resumed
  if (id !== null) heard({ kind: 'open', conversation: id, fresh: false })
  const recorder = recorderOf(() => id)
  const idle = screen('idle')
  const box = idle.split('\n').findIndex((line) => line.startsWith('>')) + 1
  takeTerminal({
    screens: { idle: `${idle}\u001b[${String(box)};3H`, working: screen('working-1'), permission: screen('permission') },
    recorder: {
      ...recorder,
      // A new terminal makes its conversation with the first message, titled at once (agy 1.6.7, measured), and never says which it is.
      began: (text) => {
        if (id === null) { id = randomUUID(); change(id, process.cwd(), () => ({ title: text })); heard({ kind: 'open', conversation: id, fresh: true }) }
        recorder.began(text)
      },
    },
  })
}

const args = process.argv.slice(2)
const [first, second] = args
// Apiary runs its chats in the session's folder, and what it only asks from the person's home folder.
const surface = first === undefined || first === '--conversation' ? 'terminal' : first === 'acp' && process.cwd() !== process.env.HOME ? 'chat' : 'other'
started(surface)

function refuse(why) {
  complain(why, args)
  process.stderr.write(`agy: ${why}\n`)
  process.exit(1)
}

if (behaviour.silent && first === 'usage') setInterval(() => {}, 1000)
else if (first === '--version' && args.length === 1) sayVersion(VERSION)
else if (first === 'usage' && second === '--json' && args.length === 2) process.stdout.write(recorded('usage.json'))
else if (first === 'acp' && args.length === 1) speakAcp()
else if (first === undefined) drawTerminal(null)
else if (first === '--conversation' && args.length === 2) {
  if (conversation(second) === null) refuse(`no conversation ${String(second)}`)
  drawTerminal(second)
} else refuse('unknown arguments')
