#!/usr/bin/env node
// A stand-in for `claude` in chat mode (`--input-format/--output-format stream-json`), speaking the
// protocol main/chat/protocol.ts documents, measured from claude 2.1.286. For integration and e2e
// tests only — never real tokens.
//
// Per user message it streams a reply, word by word. A message containing "permission" first asks
// to run a Bash command and waits for the answer; "slow" streams long enough to be interrupted;
// "background" starts a background task that finishes a moment after the turn (a "held" one only
// on a `/report-back` message or a SIGUSR2), which (as in the real one) starts a turn of its own; "linger" holds the turn open after its reply until a message
// joins it or it is interrupted (an interrupt ends it as an interrupted turn). "find" first calls
// Apiary's `find_sessions` MCP tool, as a resident does; "crash" dies part-way through its reply. A message sent mid-turn joins that turn: it is replayed
// before the turn's end and answered in it, with one `result` for both. The session id comes from
// `--resume <id>`.
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
// Run in a terminal (no stream-json), it takes the screen as claude's TUI does; until a `tui` pty
// shows that, `sendPrompt` waits out its whole 20 s cap before writing.
if (process.stdout.isTTY && !args.includes('--input-format')) process.stdout.write('\u001b[?1049hfake claude is up\r\n')
// `--session-id <id>` starts a new session under that id and writes its file from the first message, as claude does.
const fresh = args.includes('--session-id')
// With `--resume <parent> --fork-session` too, that id is the new session's and the parent is only read.
let sessionId = fresh ? args[args.indexOf('--session-id') + 1] : args.includes('--resume') ? args[args.indexOf('--resume') + 1] : randomUUID()
// After /clear the new session is written to its own JSONL, as claude writes it, so Apiary can
// index it and a tab can follow the chat there (sessions before it are the fixture's, not ours).
let cleared = fresh
const ROOT = process.env.APIARY_CONFIG_ROOT || process.env.CLAUDE_CONFIG_DIR || ''
function persist(o) {
  if (!cleared || ROOT === '' || (o.type !== 'user' && o.type !== 'assistant')) return
  const dir = join(ROOT, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const line = { ...o, cwd: process.cwd(), sessionId, isSidechain: false, version: '2.1.286', timestamp: o.timestamp ?? new Date().toISOString() }
  appendFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify(line)}\n`)
}
const out = (o) => { process.stdout.write(`${JSON.stringify(o)}\n`); persist(o) }

// `APIARY_FAKE_CLAUDE_LOG`: every message it is given, one JSON line each ({ sessionId, text, mode }),
// so a test (the auto-continue bed) can see what reached claude.
function record(text, how) {
  const file = process.env.APIARY_FAKE_CLAUDE_LOG
  if (file) appendFileSync(file, `${JSON.stringify({ sessionId, text, mode: how, at: new Date().toISOString() })}\n`)
}

// `claude --resume <id> -p -- <text>`, as the scheduled-message job runs it with Apiary closed:
// record the message, answer once, exit.
if (args.includes('-p')) {
  const dash = args.indexOf('--')
  record(dash >= 0 ? args.slice(dash + 1).join(' ') : '', 'print')
  process.stdout.write('ok\n')
  process.exit(0)
}

/**
 * Claude Code's usage-limit line (a `<synthetic>` assistant message, as 2.1.x writes it), with the
 * reset `minutes` ahead on this machine's clock, written to the session file whatever `cleared`
 * says: the limit is what the test is about.
 */
function limitHit(minutes) {
  const reset = new Date(Math.ceil((Date.now() + minutes * 60_000) / 60_000) * 60_000)
  const h = reset.getHours()
  const clock = `${String(h % 12 === 0 ? 12 : h % 12)}:${String(reset.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`
  const o = {
    type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', session_id: sessionId,
    message: { id: randomUUID(), model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: `You've hit your limit · resets ${clock}` }] },
  }
  process.stdout.write(`${JSON.stringify(o)}\n`)
  if (ROOT !== '') {
    const dir = join(ROOT, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ ...o, uuid: randomUUID(), cwd: process.cwd(), sessionId, isSidechain: false, version: '2.1.286', timestamp: new Date().toISOString() })}\n`)
  }
  out({ type: 'result', subtype: 'success', is_error: true, session_id: sessionId, modelUsage: {} })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let initialised = false
/**
 * Two MCP servers, answered as claude 2.1.316 answers the control requests (shapes in
 * src/main/chat/mcpProtocol.ts): a stdio one that is connected, and an http one that needs a
 * sign-in. A string is an error answer.
 */
const mcpServers = [
  { name: 'files', status: 'connected', scope: 'user', transport: 'stdio', serverInfo: { name: 'files', version: '1.2.0' }, tools: [{ name: 'read' }, { name: 'write' }] },
  { name: 'tracker', status: 'needs-auth', scope: 'project', transport: 'http', tools: [] },
]
function mcpAnswer(req) {
  if (req.subtype === 'mcp_status') return { mcpServers }
  const server = mcpServers.find((s) => s.name === req.serverName)
  if (server === undefined) return `Server not found: ${String(req.serverName)}`
  if (req.subtype === 'mcp_toggle') { server.status = req.enabled ? 'connected' : 'disabled'; return {} }
  if (req.subtype === 'mcp_reconnect') {
    if (server.status === 'disabled') return `MCP server ${server.name} is disabled — enable it (mcp_toggle) before reconnecting`
    if (server.status !== 'needs-auth') server.status = 'connected'
    return {}
  }
  if (req.subtype === 'mcp_authenticate') return { authUrl: `https://auth.example.com/${server.name}?state=s1`, requiresUserAction: true, callbackExpected: true }
  if (req.subtype === 'mcp_oauth_callback_url') {
    if (!req.callbackUrl.includes('code=')) return 'Invalid callback URL: missing authorization code.'
    server.status = 'connected'
    return {}
  }
  if (req.subtype === 'mcp_clear_auth') { server.status = 'needs-auth'; return {} }
  return `${String(req.subtype)} is not supported`
}

let interrupted = false
// Messages sent while a turn is running, waiting for it to take them in.
let busy = false
const absorbed = []
const replay = (text) => out({
  type: 'user', uuid: randomUUID(), session_id: sessionId, isReplay: true, timestamp: new Date().toISOString(),
  message: { role: 'user', content: [{ type: 'text', text }] },
})
let mode = args.includes('--permission-mode') ? args[args.indexOf('--permission-mode') + 1] : 'default'
const waiting = new Map()
const MODELS = [
  { value: 'default', resolvedModel: 'claude-fake-1', displayName: 'Default (recommended)', description: 'Fake 1 · for tests', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { value: 'claude-fake-1', resolvedModel: 'claude-fake-1', displayName: 'Fake 1', description: 'The default', supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { value: 'fast', resolvedModel: 'claude-fast-2', displayName: 'Fast 2', description: 'Fastest for quick answers' },
]
let model = args.includes('--model') ? (MODELS.find((m) => m.value === args[args.indexOf('--model') + 1])?.resolvedModel ?? 'claude-fake-1') : 'claude-fake-1'
let effort = args.includes('--effort') ? args[args.indexOf('--effort') + 1] : 'medium'

const assistant = (content) => out({
  type: 'assistant', uuid: randomUUID(), session_id: sessionId, timestamp: new Date().toISOString(),
  message: { role: 'assistant', content, usage: { input_tokens: 10, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 } },
})

async function stream(text, linger = false) {
  out({ type: 'stream_event', event: { type: 'message_start' } })
  out({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'thinking' } } })
  out({ type: 'system', subtype: 'thinking_tokens', estimated_tokens: 120 })
  await sleep(50)
  out({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: '' } } })
  for (const word of text.split(/(?<= )/)) {
    if (interrupted) return false
    out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: word } } })
    await sleep(text.length > 200 ? 40 : 15)
  }
  // "linger" keeps the turn open until a message has joined it, so a test can send mid-turn
  // without racing the reply's end. An interrupt during the hold ends the turn as an interrupted one.
  if (linger) for (let i = 0; i < 1000 && absorbed.length === 0 && !interrupted; i++) await sleep(10)
  if (interrupted) return false
  assistant([{ type: 'text', text }])
  return true
}

async function turn(text) {
  interrupted = false
  // As claude 2.1.341 does on each turn: the account's limits, as fractions, resets in Unix seconds.
  if (!text.startsWith('/')) {
    out({
      type: 'rate_limit_event', session_id: sessionId,
      rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.14, resetsAt: 1797496200, status: 'allowed' }, seven_day: { utilization: 0.05, resetsAt: 1798041600, status: 'allowed' } } },
    })
  }
  // As claude does: /clear starts a new conversation under a new session id, in the same process;
  // a local command answers with a synthetic message and no user message is replayed.
  if (text === '/clear') {
    sessionId = randomUUID()
    cleared = true
    out({ type: 'system', subtype: 'init', session_id: sessionId, model, permissionMode: mode })
    out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, modelUsage: {} })
    return
  }
  // A message that ends no turn: no reply and no `result`. Apiary marks a chat busy when it sends,
  // so this is the chat left busy with nothing running, which only Stop can end; an interrupt with
  // no turn running is answered and nothing more (measured on claude 2.1.302).
  if (text === '/silent') return
  // `/limit [minutes]`: the turn stops at a usage limit that resets that many minutes ahead (1).
  if (text === '/limit' || text.startsWith('/limit ')) { limitHit(Number(text.slice('/limit'.length).trim() || '1')); return }
  // `/signed-out`: Claude Code refusing its login, in the shape its transcripts have (`error` beside a `<synthetic>` message, 2.1.346).
  if (text === '/signed-out') {
    out({
      type: 'assistant', uuid: randomUUID(), session_id: sessionId, parent_tool_use_id: null, error: 'authentication_failed',
      message: { id: randomUUID(), model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'Failed to authenticate: OAuth session expired and could not be refreshed' }] },
    })
    out({ type: 'result', subtype: 'success', is_error: true, session_id: sessionId, modelUsage: {} })
    return
  }
  // Finishes every "held" background task, each with the turn of its own that ends the chat's busy.
  if (text === '/report-back') { for (const finish of held.splice(0)) finish(); return }
  if (text === '/context') {
    assistant([{ type: 'text', text: '## Context Usage\n\n**Tokens:** 4k / 200k (2%)' }])
    out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, modelUsage: {} })
    return
  }
  if (!initialised) {
    initialised = true
    out({ type: 'system', subtype: 'init', session_id: sessionId, model, permissionMode: mode })
  }
  replay(text)
  if (text.includes('crash')) {
    // Dies mid-turn, as a claude that loses its API connection or is killed does.
    await stream('Starting to ')
    process.stderr.write('fatal: the fake fell over\n')
    process.exit(3)
  }
  if (text.includes('find')) {
    // A resident's turn: it calls one of Apiary's MCP tools, takes a moment over it, then answers.
    const toolUseId = `toolu_${randomUUID()}`
    assistant([{ type: 'tool_use', id: toolUseId, name: 'mcp__apiary__find_sessions', input: { query: text } }])
    await sleep(400)
    out({ type: 'user', uuid: randomUUID(), session_id: sessionId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'No sessions matched.' }] } })
  }
  if (text.includes('refused')) {
    // A resident's call refused twice with the same wording, its result as text blocks the way Claude Code writes an MCP error.
    for (const n of [1, 2]) {
      const toolUseId = `toolu_${randomUUID()}`
      assistant([{ type: 'tool_use', id: toolUseId, name: 'mcp__apiary__offer', input: {} }])
      const content = [{ type: 'text', text: `<tool_use_error>offer says: summary must be 1 to 200 characters (try ${String(n)})</tool_use_error>` }]
      out({ type: 'user', uuid: randomUUID(), session_id: sessionId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: true }] } })
    }
  }
  if (text.includes('background')) {
    const toolUseId = `toolu_${randomUUID()}`
    const taskId = `bfake${String(Date.now() % 100000)}`
    const description = 'Sleep, then say done'
    assistant([{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command: 'sleep 1; echo done', description, run_in_background: true } }])
    running.set(taskId, { task_id: taskId, task_type: 'local_bash', description })
    out({ type: 'system', subtype: 'background_tasks_changed', tasks: [...running.values()] })
    out({
      type: 'user', uuid: randomUUID(), session_id: sessionId,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: `Command running in background with ID: ${taskId}. Output is being written to: /tmp/${taskId}.output`, is_error: false }] },
    })
    await stream('Started it in the background.')
    const finish = () => {
      queue = queue.then(async () => {
        // Stopped already (`stop_task`): nothing more comes of it.
        if (!running.delete(taskId)) return
        out({ type: 'system', subtype: 'background_tasks_changed', tasks: [...running.values()] })
        out({ type: 'system', subtype: 'task_notification', task_id: taskId, tool_use_id: toolUseId, status: 'completed', summary: `Background command "${description}" completed (exit code 0)` })
        out({ type: 'system', subtype: 'init', session_id: sessionId, model, permissionMode: mode })
        await stream('The background task finished.')
        result()
      })
    }
    if (text.includes('held')) held.push(finish)
    else setTimeout(finish, text.includes('long') ? 600_000 : 1500)
  } else if (text === 'elicit me') {
    // An MCP server's form, as claude 2.1.341 passes it on, then the answer echoed back.
    const requestId = randomUUID()
    out({
      type: 'control_request', request_id: requestId,
      request: {
        subtype: 'elicitation', mcp_server_name: 'apiary-playbooks', message: 'Which runner should e2e run on?', mode: 'form',
        requested_schema: { type: 'object', properties: { runner: { type: 'string', default: 'nuwan-runner' } }, required: ['runner'] },
        property_order: ['runner'],
      },
    })
    const answer = await new Promise((resolve) => waiting.set(requestId, resolve))
    await stream(`ELICITED ${answer.action} ${JSON.stringify(answer.content ?? {})}`)
  } else if (text.includes('answer-quiet')) {
    await stream('Quiet.')
  } else if (text.includes('permission')) {
    const toolUseId = `toolu_${randomUUID()}`
    const input = { command: 'echo fake-ran', description: 'Print a marker' }
    assistant([{ type: 'tool_use', id: toolUseId, name: 'Bash', input }])
    const requestId = randomUUID()
    out({
      type: 'control_request', request_id: requestId,
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input, description: 'Print a marker', tool_use_id: toolUseId,
        permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }] },
    })
    const answer = await new Promise((resolve) => waiting.set(requestId, resolve))
    const allowed = answer.behavior === 'allow'
    out({
      type: 'user', uuid: randomUUID(), session_id: sessionId,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: allowed ? 'fake-ran' : answer.message, is_error: !allowed }] },
    })
    await stream(allowed ? 'The command ran.' : 'Understood, I did not run it.')
  } else {
    const reply = text.includes('slow')
      ? Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ')
      : `You said: ${text}`
    // Only the message that opens the turn lingers; one that joins it (even saying "linger") does not.
    const finished = await stream(reply, text.includes('linger'))
    if (!finished) {
      absorbed.length = 0
      out({ type: 'user', uuid: randomUUID(), session_id: sessionId, message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
      out({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sessionId, modelUsage: {} })
      return
    }
  }
  // A turn opened by a "merge" message takes in what was sent meanwhile as one message, a text block
  // per line, as claude 2.1.341 takes in lines that queued up behind a turn: one replay for them all.
  if (text.includes('merge') && absorbed.length > 0) {
    const texts = absorbed.splice(0)
    out({
      type: 'user', uuid: randomUUID(), session_id: sessionId, isReplay: true, timestamp: new Date().toISOString(),
      message: { role: 'user', content: texts.map((t, i) => ({ type: 'text', text: i < texts.length - 1 ? `${t}\n` : t })) },
    })
    await stream(`You said: ${texts.join(' ')}`)
  }
  // Whatever was sent meanwhile is taken in now and answered in this same turn.
  while (absorbed.length > 0) {
    const next = absorbed.shift()
    replay(next)
    await stream(`You said: ${next}`)
  }
  result()
}

function result() {
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, duration_ms: 1234, modelUsage: { 'claude-fake-1': { contextWindow: 200000 } } })
}

// As the real claude does: SIGTERM ends it with exit code 143, not death by the signal.
process.on('SIGTERM', () => { process.exit(143) })

let queue = Promise.resolve()
/** "held" background tasks, finished only by a `/report-back` message or a SIGUSR2 (which sends
 *  no message, so the turn the task starts stays one claude began on its own): a test sees them in
 *  flight for as long as it needs. */
const held = []
process.on('SIGUSR2', () => { for (const finish of held.splice(0)) finish() })
/** The background tasks running now, as claude lists them in `background_tasks_changed`. */
const running = new Map()
createInterface({ input: process.stdin }).on('line', (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.type === 'user') {
    const text = msg.message.content.map((b) => b.text ?? '').join('')
    record(text, 'chat')
    if (busy && !text.startsWith('/')) { absorbed.push(text); return }
    busy = true
    queue = queue.then(() => turn(text)).finally(() => { busy = false })
  } else if (msg.type === 'control_request') {
    const req = msg.request
    let response = {}
    if (req.subtype === 'interrupt') interrupted = true
    if (req.subtype === 'set_permission_mode') mode = req.mode
    if (req.subtype === 'set_model') {
      model = MODELS.find((m) => m.value === req.model)?.resolvedModel ?? req.model
      // As claude 2.1.353 does it: a replayed line before the answer, with no turn and no `result`.
      out({
        type: 'user', uuid: randomUUID(), session_id: sessionId, parent_tool_use_id: null, timestamp: new Date().toISOString(), isReplay: true,
        message: { role: 'user', content: `<local-command-stdout>Set model to \`${req.model} (${model})\`</local-command-stdout>` },
        local_command_run: { command: 'model', args: req.model },
      })
    }
    if (req.subtype === 'apply_flag_settings' && req.settings?.effortLevel) effort = req.settings.effortLevel
    if (req.subtype === 'initialize') {
      response = {
        models: MODELS,
        current_permission_mode: mode,
        commands: [
          { name: 'clear', description: 'Clear conversation history and free up context', argumentHint: '' },
          { name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '<optional custom summarization instructions>' },
          { name: 'context', description: 'Show current context usage', argumentHint: '' },
        ],
      }
    }
    if (req.subtype === 'get_settings') response = { effective: { effortLevel: effort }, applied: { model, effort: null } }
    if (req.subtype === 'stop_task') {
      if (!running.has(req.task_id)) {
        out({ type: 'control_response', response: { subtype: 'error', request_id: msg.request_id, error: `No task found with ID: ${req.task_id}` } })
        return
      }
      running.delete(req.task_id)
      out({ type: 'system', subtype: 'background_tasks_changed', tasks: [...running.values()] })
    }
    if (req.subtype === 'get_context_usage') response = { totalTokens: 4010, maxTokens: 200000, rawMaxTokens: 200000, percentage: 2, categories: [] }
    if (req.subtype.startsWith('mcp_')) {
      const answer = mcpAnswer(req)
      if (typeof answer === 'string') {
        out({ type: 'control_response', response: { subtype: 'error', request_id: msg.request_id, error: answer } })
        return
      }
      response = answer
    }
    out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response } })
  } else if (msg.type === 'control_response') {
    waiting.get(msg.response.request_id)?.(msg.response.response)
    waiting.delete(msg.response.request_id)
  }
// Like the real one, it takes a moment to shut down after stdin closes — long enough that a
// SIGTERM sent right after arrives first.
}).on('close', () => { void queue.then(() => sleep(300)).then(() => process.exit(0)) })
