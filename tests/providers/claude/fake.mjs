#!/usr/bin/env node
// `claude` acting neutral steps, in the three ways Apiary runs it: a stream-json chat, a terminal, and one question.
// What it refuses is in rules.mjs.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { answer, behaviour, complain, heard, lost, newTurn, sayVersion, started } from '../stage.mjs'
import { takeTerminal } from '../terminal.mjs'
import { conversationFile, processFile, VERSION, writer } from './files.mjs'
import { EFFORTS, lineProblem, readArgs } from './rules.mjs'
import { mcp, speaker } from './speaks.mjs'

const args = process.argv.slice(2)
const { options, prompt, wrong } = readArgs(args)
const surface = options['-p'] || options['--version'] ? 'other' : options['--input-format'] === undefined ? 'terminal' : 'chat'
started(surface)
if (!behaviour.ignoresStop) process.on('SIGTERM', () => { process.exit(143) })

function refuse(why, wrong = true) {
  if (wrong) complain(why, args)
  process.stderr.write(`error: ${why}\n`)
  process.exit(1)
}

const EDITS = ['Edit', 'Write', 'NotebookEdit']
const MODELS = [
  { value: 'default', resolvedModel: 'claude-heron-1', displayName: 'Default (recommended)', description: 'Heron 1', supportedEffortLevels: EFFORTS },
  { value: 'heron', resolvedModel: 'claude-heron-1', displayName: 'Heron', description: 'For everyday tasks', supportedEffortLevels: EFFORTS },
  { value: 'wren', resolvedModel: 'claude-wren-1', displayName: 'Wren', description: 'Fastest for quick answers', supportedEffortLevels: EFFORTS },
]
/** The names `/model` takes in a terminal. */
const TERMINAL_MODELS = ['default', 'opus', 'sonnet', 'haiku']
const LIMIT = 'You\'ve hit your limit'
const SIGNED_OUT = 'Failed to authenticate: OAuth session expired and could not be refreshed'

/** The session this process is on: a new one, an old one, or a copy of an old one under a new id. */
function sessionOf() {
  const old = options['--resume']
  if (old === undefined) {
    const id = options['--session-id'] ?? randomUUID()
    if (conversationFile(id) !== null) refuse(`Session ID ${id} is already in use.`)
    return { id, fresh: true, write: writer(id) }
  }
  const file = conversationFile(old)
  if (file === null) refuse(`No conversation found with session ID: ${old}`, !lost(old))
  const id = options['--fork-session'] ? options['--session-id'] ?? randomUUID() : old
  return { id, fresh: id !== old, write: writer(id, id === old ? null : file) }
}

const timeOf = (ms) => {
  const at = new Date(ms)
  const h = at.getHours()
  return `${String(h % 12 === 0 ? 12 : h % 12)}:${String(at.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`
}
/** Claude Code speaking for itself, when the model could not be asked. */
const notice = (error, text) => ({ type: 'assistant', isApiErrorMessage: true, error, message: { id: randomUUID(), model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] } })
const limitText = (resetsAtMs) => (resetsAtMs === null ? LIMIT : `${LIMIT} · resets ${timeOf(resetsAtMs)}`)

function chat() {
  const session = sessionOf()
  heard({ kind: 'open', conversation: session.id, fresh: session.fresh })
  if (EDITS.every((tool) => options['--disallowedTools']?.includes(tool))) heard({ kind: 'restricted', conversation: session.id })
  const file = processFile(session.id, 'sdk-cli')
  let mode = options['--permission-mode'] ?? 'default'
  let model = options['--model'] ?? 'default'
  let effort = options['--effort'] ?? 'medium'
  const neutral = (m) => (m === 'default' ? 'manual' : m)
  if (options['--permission-mode'] !== undefined) heard({ kind: 'mode', mode: neutral(mode) })
  if (options['--model'] !== undefined) heard({ kind: 'model', model })
  if (options['--effort'] !== undefined) heard({ kind: 'effort', effort })
  const running = () => MODELS.find((m) => m.value === model)?.resolvedModel ?? model

  let turn = null
  const joining = []
  const questions = new Map()
  const out = (line) => { process.stdout.write(`${JSON.stringify({ session_id: session.id, ...line })}\n`) }
  /** A message is printed and kept under one id. */
  const send = (line) => {
    const whole = { uuid: randomUUID(), timestamp: new Date().toISOString(), ...line }
    out({ parent_tool_use_id: null, ...whole })
    session.write(whole)
  }
  const stream = (event) => { out({ type: 'stream_event', parent_tool_use_id: null, event }) }
  const claude = speaker({
    id: session.id, send,
    write: (text, first) => {
      if (first) {
        stream({ type: 'message_start' })
        stream({ type: 'content_block_start', content_block: { type: 'text', text: '' } })
      }
      stream({ type: 'content_block_delta', delta: { type: 'text_delta', text } })
    },
  })

  const request = (use, extra, asked) => new Promise((resolve) => {
    const id = randomUUID()
    questions.set(id, { input: use.input, resolve, ...asked })
    out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: use.name, input: use.input, tool_use_id: use.id, ...extra } })
  })
  const actor = {
    ...claude,
    ask: async (does, always) => {
      const use = claude.asked(does)
      const suggestions = always ? [{ type: 'addRules', rules: [{ toolName: use.name, ruleContent: does.subject }], behavior: 'allow', destination: 'localSettings' }] : []
      const said = await request(use, { description: use.input.description ?? '', ...(always ? { permission_suggestions: suggestions } : {}) }, { suggestions })
      if (said.behavior === 'deny') { claude.result(use, said.message, true); return 'deny' }
      return said.updatedPermissions === undefined ? 'allow' : 'always'
    },
    question: async ({ text, choices }) => {
      claude.flush()
      const input = { questions: [{ question: text, header: 'Question', options: choices.map((label) => ({ label, description: label })), multiSelect: false }] }
      const use = { type: 'tool_use', id: `toolu_${randomUUID()}`, name: 'AskUserQuestion', input }
      claude.message([use])
      const { updatedInput, message } = await request(use, {}, { suggestions: [], questions: [text] })
      const chosen = updatedInput?.answers[text] ?? message
      claude.result(use, `User has answered your questions: "${text}"="${chosen}".`, false)
      return chosen
    },
    unknown: () => { out({ type: 'a_line_apiary_never_heard_of', anything: { at: 'all' } }) },
    beforeCrash: () => { process.stderr.write('fatal: it fell over\n') },
  }

  const limits = (status, resetsAtMs) => {
    const window = { utilization: status === 'rejected' ? 1 : 0.14, status, ...(resetsAtMs === null ? {} : { resetsAt: Math.round(resetsAtMs / 1000) }) }
    out({ type: 'rate_limit_event', rate_limit_info: { status, rateLimitType: 'five_hour', unifiedWindows: { five_hour: window } } })
  }
  const takeIn = (text) => {
    heard({ kind: 'prompt', text })
    send({ type: 'user', isReplay: true, message: { role: 'user', content: [{ type: 'text', text }] } })
  }
  const result = (subtype, failed = false) => {
    out({ type: 'result', subtype, is_error: failed, num_turns: 1, duration_ms: 12, modelUsage: { [running()]: { contextWindow: 200_000 } } })
  }

  const act = async (text) => {
    const mine = newTurn()
    turn = mine
    file({ status: 'busy' })
    out({ type: 'system', subtype: 'init', model: running(), permissionMode: mode, cwd: process.cwd(), claude_code_version: VERSION })
    let next = text
    let ended
    do {
      takeIn(next)
      ended = await answer(next, actor, mine)
      if (ended.end !== 'stopped') claude.flush()
      next = ended.end === 'done' ? joining.shift() : undefined
    } while (next !== undefined)
    joining.length = 0
    turn = null
    file({ status: 'idle' })
    if (ended.end === 'stopped') {
      // What it was in the middle of saying goes.
      claude.forget()
      for (const id of questions.keys()) out({ type: 'control_cancel_request', request_id: id })
      questions.clear()
      send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
      result('error_during_execution', true)
    } else if (ended.end === 'limit') {
      limits('rejected', ended.resetsAtMs)
      send(notice('rate_limit', limitText(ended.resetsAtMs)))
      result('success', true)
    } else if (ended.end === 'signed-out') {
      send(notice('authentication_failed', SIGNED_OUT))
      result('success', true)
    } else {
      limits('allowed', Date.now() + 3_600_000)
      result(ended.end === 'unknown' ? 'ended_in_a_way_apiary_never_heard_of' : 'success')
    }
  }

  const controls = {
    initialize: () => ({ models: MODELS, current_permission_mode: mode, commands: [{ name: 'compact', description: 'Keeps a summary', argumentHint: '' }] }),
    interrupt: () => { heard({ kind: 'stop' }); turn?.stop(); return {} },
    get_settings: () => ({ effective: { effortLevel: effort }, applied: { model: running(), effort: null } }),
    get_context_usage: () => ({ totalTokens: 4010, maxTokens: 200_000 }),
    set_permission_mode: (r) => { mode = r.mode; heard({ kind: 'mode', mode: neutral(mode) }); return {} },
    set_model: (r) => {
      model = r.model
      heard({ kind: 'model', model })
      // It says so as a local command's output, before its answer (2.1.353).
      out({ type: 'user', uuid: randomUUID(), parent_tool_use_id: null, isReplay: true, message: { role: 'user', content: `<local-command-stdout>Set model to \`${model} (${running()})\`</local-command-stdout>` } })
      return {}
    },
    apply_flag_settings: (r) => { effort = r.settings.effortLevel; heard({ kind: 'effort', effort }); return {} },
  }

  createInterface({ input: process.stdin }).on('line', (text) => {
    const line = JSON.parse(text)
    const asked = questions.get(line.response?.request_id)
    const no = lineProblem(line, asked)
    if (no !== null) complain(no, line)
    if (behaviour.silent) return
    if (line.type === 'control_request') {
      const { subtype } = line.request
      const said = no ?? (subtype.startsWith('mcp_') ? mcp(line.request) : controls[subtype](line.request))
      const response = typeof said === 'string' ? { subtype: 'error', error: said } : { subtype: 'success', response: said }
      out({ type: 'control_response', response: { request_id: line.request_id, ...response } })
    } else if (no !== null) return
    else if (line.type === 'control_response') {
      questions.delete(line.response.request_id)
      asked.resolve(line.response.response)
    } else {
      const said = line.message.content.map((b) => b.text).join('')
      // One written while it works joins the turn.
      if (turn === null) void act(said)
      else joining.push(said)
    }
  }).on('close', () => { if (!behaviour.ignoresStop) process.exit(0) })
}

function terminal() {
  const screen = (name) => readFileSync(new URL(`../../fixtures/activity/${name}.txt`, import.meta.url), 'utf8')
  const session = sessionOf()
  heard({ kind: 'open', conversation: session.id, fresh: session.fresh })
  const file = processFile(session.id, 'cli')
  const claude = speaker({ id: session.id, send: session.write })
  takeTerminal({
    screens: { idle: screen('idle-after-answer'), working: screen('working'), permission: screen('permission-prompt') },
    recorder: {
      ...claude,
      shows: (name) => { file({ status: { idle: 'idle', working: 'busy', permission: 'waiting' }[name] }) },
      began: (text) => { session.write({ type: 'user', message: { role: 'user', content: text } }) },
      ended: () => { claude.flush() },
    },
    commands: {
      '/model': (text) => {
        const model = text.slice('/model '.length)
        if (!TERMINAL_MODELS.includes(model)) complain(`Model '${model}' not found`, text)
        heard({ kind: 'model', model })
      },
      '/rename': (text) => {
        const name = text.slice('/rename '.length)
        file({ name, nameSource: 'user' })
        session.write({ type: 'custom-title', customTitle: name })
      },
    },
  })
}

/** One answer about a conversation, from a copy of it that is not kept. */
async function oneAnswer() {
  const about = options['--resume']
  for (const flag of ['--fork-session', '--no-session-persistence', '--safe-mode', '--strict-mcp-config']) if (!options[flag]) refuse(`a question about a session without ${flag} would change it`)
  if (options['--tools']?.join('') !== '') refuse('a question about a session with tools could change more than it')
  if (about === undefined || conversationFile(about, true) === null) refuse(`No conversation found with session ID: ${String(about)}`)
  heard({ kind: 'asked', conversation: about, text: prompt })
  const turn = newTurn()
  const ended = await answer(prompt, { say: () => {} }, turn)
  const said = { limit: limitText(ended.resetsAtMs ?? null), 'signed-out': SIGNED_OUT }[ended.end]
  process.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: said !== undefined, result: said ?? turn.said, session_id: randomUUID() })}\n`)
  process.exit(said === undefined ? 0 : 1)
}

/** `/usage` is the program's own command: no model is asked. */
function usage() {
  const resets_at = '2026-12-30T08:00:00Z'
  process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'init', claude_code_version: VERSION })}\n`)
  process.stdout.write(`${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [] }, usage_report: { rate_limits: { limits: [{ kind: 'session', percent: 40, resets_at }, { kind: 'weekly_all', percent: 12, resets_at }] } } })}\n`)
}

if (wrong !== null) refuse(wrong)
else if (options['--version']) sayVersion(`${VERSION} (Claude Code)`)
else if (surface === 'chat') chat()
else if (surface === 'terminal') terminal()
else if (prompt === '/usage') usage()
else void oneAnswer()
