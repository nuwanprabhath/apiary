#!/usr/bin/env node
// `codex` acting neutral steps: `--version`, `login status`, `app-server` on its pipes, and its terminal (tui.mjs). Its shapes (shapes.mjs) and what
// it refuses (rules.mjs) are written from Codex's documentation and source at rust-v0.180.0, never from a run of it.
// Beyond what every stand-in does, `behaviour.json` may say:
//   signIn: 'chatgpt' (default) | 'apiKey' | 'none'   overloaded: how many requests it is too busy for
//   refusesUntrusted   it no longer takes that policy   asksUnknown   each turn opens with a request nobody knows
//   heldElsewhere      another program is writing the conversation
import { createInterface } from 'node:readline'
import { answer, behaviour, change, complain, conversation, conversations, heard, keep, newTurn, sayVersion, started } from '../stage.mjs'
import { answerProblem, refusal } from './rules.mjs'
import * as shapes from './shapes.mjs'
import { drawTerminal, isTerminal } from './tui.mjs'

const VERSION = behaviour.version ?? '0.180.0'
const SIGN_IN = behaviour.signIn ?? 'chatgpt'
const MODES = { 'untrusted user': 'manual', 'on-request user': 'acceptEdits', 'on-request auto_review': 'auto' }
const argv = process.argv.slice(2)

if (argv.join(' ') === '--version') {
  started('other')
  sayVersion(`codex-cli ${VERSION}`)
} else if (argv.join(' ') === 'login status') {
  const said = { chatgpt: 'Logged in using ChatGPT', apiKey: 'API key configured - sk-proj-***ABCDE', none: 'Not logged in' }
  started('other')
  process.stderr.write(`${said[SIGN_IN]}\n`)
  process.exit(SIGN_IN === 'none' ? 1 : 0)
} else if (argv.join(' ') === 'app-server') {
  // Apiary asks for one answer from the home folder, and holds a chat in the folder of its session.
  started(process.cwd() === process.env.HOME ? 'other' : 'chat')
  serve()
} else if (isTerminal(argv)) {
  started('terminal')
  refuseLeaks()
  drawTerminal(argv)
} else {
  complain('only --version, login status, a plain app-server and a terminal are Apiary\'s to run', argv)
  process.exit(2)
}

function refuseLeaks() {
  const leaked = ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED'].filter((name) => process.env[name] !== undefined)
  if (leaked.length > 0) complain('started as if inside a sandbox of Codex\'s own', leaked)
}

function serve() {
  refuseLeaks()

  let busyFor = behaviour.overloaded ?? 0
  let count = 0
  let limit = null
  /** Threads this process has open, by id. One is on disk only once something was said in it. */
  const loaded = new Map()
  const questions = new Map()
  const server = { initialized: false, greeted: false, turn: null, isLoaded: (id) => loaded.has(id), isKept: (id) => conversation(id) !== null }

  const out = (msg) => { process.stdout.write(`${JSON.stringify(msg)}\n`) }
  const notify = (method, params) => { out({ method, params, emittedAtMs: Date.now() }) }
  const nextItem = () => { count += 1; return `live-${String(count)}` }

  /** Asks, and waits as long as it takes. */
  const request = (method, params) => new Promise((resolve) => {
    count += 1
    questions.set(count, { method, params, resolve })
    out({ method, id: count, params })
  })
  /** `serverRequest/resolved` follows every answer, and closes what a turn leaves open. */
  const resolved = (id) => { const { params } = questions.get(id); questions.delete(id); notify('serverRequest/resolved', { threadId: params.threadId, requestId: id }) }

  /** `done` keeps an item: Codex writes each one as it ends. */
  function actorOf(at, cwd, done) {
    let speaking = null
    let waiting = null
    const item = (method, value, time) => { notify(method, { item: value, ...at, [time]: Date.now() }) }
    const start = (value) => { item('item/started', value, 'startedAtMs') }
    const complete = (value) => { item('item/completed', value, 'completedAtMs'); done(value) }
    /** The message under way is whole once something else happens. */
    const hush = () => { if (speaking !== null) complete(speaking); speaking = null }
    return {
      hush,
      say: (text) => {
        if (speaking === null) { speaking = { type: 'agentMessage', id: nextItem(), text: '', phase: 'final_answer' }; start(speaking) }
        speaking.text += text
        notify('item/agentMessage/delta', { ...at, itemId: speaking.id, delta: text })
      },
      think: (text) => {
        hush()
        const thought = { type: 'reasoning', id: nextItem(), summary: [], content: [] }
        start(thought)
        notify('item/reasoning/summaryPartAdded', { ...at, itemId: thought.id, summaryIndex: 0 })
        notify('item/reasoning/summaryTextDelta', { ...at, itemId: thought.id, delta: text, summaryIndex: 0 })
        complete({ ...thought, summary: [text] })
      },
      tool: (call, result, failed) => {
        hush()
        const asked = waiting?.call.subject === call.subject ? waiting.item : null
        waiting = null
        const own = asked ?? shapes.toolItem(call, cwd, nextItem())
        if (asked === null) start(own)
        if (own.type === 'commandExecution') notify('item/commandExecution/outputDelta', { ...at, itemId: own.id, delta: result })
        complete(shapes.finished(own, result, failed))
      },
      ask: async (call, always) => {
        hush()
        waiting = { call, item: shapes.toolItem(call, cwd, nextItem()) }
        start(waiting.item)
        const { method, params } = shapes.approvalOf(waiting.item, at, always)
        const { decision } = await request(method, params)
        if (decision === 'decline') { complete({ ...waiting.item, status: 'declined' }); waiting = null }
        return { accept: 'allow', acceptForSession: 'always', decline: 'deny' }[decision]
      },
      question: async (asked) => {
        hush()
        const { answers } = await request('item/tool/requestUserInput', shapes.question(asked, at, nextItem()))
        return answers.q1?.answers.join(', ') ?? 'nothing'
      },
      unknown: () => { notify('item/hologram/projected', { ...at, itemId: nextItem(), beam: { of: 'light' } }) },
    }
  }

  async function act(mine, thread, first) {
    const at = { threadId: thread.id, turnId: mine.id }
    const { id, cwd } = thread
    const keepItem = (item) => { change(id, cwd, ({ turns }) => ({ turns: [...turns.slice(0, -1), { ...turns.at(-1), items: [...turns.at(-1).items, item] }] })) }
    const actor = actorOf(at, cwd, keepItem)
    keep(id, cwd, { you: first, items: [] })
    notify('turn/started', { threadId: thread.id, turn: { id: mine.id, status: 'inProgress', items: [], error: null } })
    if (behaviour.asksUnknown) await request('item/hologram/requestApproval', { ...at, beam: 'light' })
    let ended
    mine.steered = [first]
    while (mine.steered.length > 0) {
      const text = mine.steered.shift()
      heard({ kind: 'prompt', text })
      keepItem(shapes.userMessage(text))
      ended = await answer(text, actor, mine)
      actor.hush()
      if (ended.end !== 'done') break
    }
    for (const question of [...questions.keys()]) resolved(question)
    if (ended.end === 'limit') limit = { resetsAtMs: ended.resetsAtMs }
    notify('thread/tokenUsage/updated', { ...at, tokenUsage: shapes.tokenUsage(5200) })
    server.turn = null
    notify('turn/completed', { threadId: thread.id, turn: { id: mine.id, items: [], ...shapes.ENDS[ended.end], durationMs: 9 } })
  }

  const textIn = (input) => input.map((part) => part.text ?? '').join('')
  /** What the person set, told apart from what stayed as it was. */
  const noteSettings = (thread, { approvalPolicy, approvalsReviewer, model, effort }) => {
    const mode = MODES[`${approvalPolicy} ${approvalsReviewer}`]
    if (mode !== thread.mode) heard({ kind: 'mode', mode })
    if (model !== undefined && model !== thread.model) heard({ kind: 'model', model })
    if (effort !== undefined && effort !== thread.effort) heard({ kind: 'effort', effort })
    Object.assign(thread, { mode, model: model ?? thread.model, effort: effort ?? thread.effort })
  }
  const open = (kept, params, fresh) => {
    loaded.set(kept.id, { id: kept.id, cwd: kept.cwd })
    noteSettings(loaded.get(kept.id), params)
    heard({ kind: 'open', conversation: kept.id, fresh })
    return shapes.opened(kept, params)
  }

  /** `then` runs once the answer is out, as Codex's notifications follow it. */
  const calls = {
    initialize: ({ clientInfo }) => { server.initialized = true; return { result: shapes.initialized(clientInfo, VERSION) } },
    'thread/start': (params) => {
      const id = shapes.newId()
      return { result: open({ id, cwd: params.cwd }, params, true), then: () => { notify('thread/started', { thread: shapes.thread({ id, cwd: params.cwd }) }) } }
    },
    'thread/resume': (params) => ({ result: open(conversation(params.threadId), params, false) }),
    'thread/list': ({ limit: size = 25, cursor = '0' }) => {
      const all = conversations().sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      const next = Number(cursor) + size
      return { result: { data: all.slice(Number(cursor), next).map(shapes.thread), nextCursor: next < all.length ? String(next) : null } }
    },
    'thread/turns/list': ({ threadId, limit: size = 25, cursor = '0', itemsView = 'summary' }) => {
      const { turns, updatedAtMs } = conversation(threadId)
      const all = shapes.storedTurns(turns, updatedAtMs).map((turn) => (itemsView === 'full' ? turn : { ...turn, items: [] }))
      const next = Number(cursor) + size
      return { result: { data: all.slice(Number(cursor), next), nextCursor: next < all.length ? String(next) : null, backwardsCursor: null } }
    },
    'thread/archive': ({ threadId }) => ({ result: {}, then: () => { notify('thread/archived', { threadId }) } }),
    'turn/start': (params) => {
      const thread = loaded.get(params.threadId)
      noteSettings(thread, params)
      const mine = Object.assign(newTurn(), { id: shapes.newId() })
      server.turn = mine
      return { result: { turn: { id: mine.id, status: 'inProgress', items: [], error: null } }, then: () => { void act(mine, thread, textIn(params.input)) } }
    },
    'turn/steer': ({ input }) => { server.turn.steered.push(textIn(input)); return { result: { turnId: server.turn.id } } },
    'turn/interrupt': () => { heard({ kind: 'stop' }); return { result: {}, then: () => { server.turn?.stop() } } },
    'model/list': () => ({ result: { data: shapes.MODELS, nextCursor: null } }),
    'account/read': () => ({ result: { account: { chatgpt: { type: 'chatgpt', email: 'someone@example.com', planType: 'plus' }, apiKey: { type: 'apiKey' }, none: null }[SIGN_IN], requiresOpenaiAuth: true } }),
    'account/rateLimits/read': () => ({ result: shapes.rateLimits(limit) }),
  }

  /** What the test asked it to refuse, as the real one would for reasons of its own. */
  const unwilling = ({ method, params = {} }) => {
    if (method !== 'initialize' && busyFor > 0) { busyFor -= 1; return { code: -32001, why: 'Server overloaded; retry later.' } }
    if (behaviour.refusesUntrusted && params.approvalPolicy === 'untrusted') return { code: -32602, why: '`approvalPolicy = "untrusted"` is no longer supported' }
    if (behaviour.heldElsewhere && method === 'thread/resume') return { code: -32600, why: `thread ${params.threadId} already has an active writer` }
    if (SIGN_IN !== 'chatgpt' && method === 'account/rateLimits/read') return { code: -32600, why: 'chatgpt authentication required to read rate limits' }
    return null
  }

  const answered = (msg) => {
    const question = questions.get(msg.id)
    if (question === undefined) { complain('an answer to nothing that is open', msg); return }
    const problem = answerProblem(question, msg)
    if (problem !== null) complain(problem, msg)
    // `cancel` ends the turn, which closes its questions.
    if (msg.result?.decision === 'cancel') { server.turn?.stop(); return }
    resolved(msg.id)
    question.resolve(msg.result ?? {})
  }

  createInterface({ input: process.stdin }).on('line', (line) => {
    const msg = JSON.parse(line)
    if (msg.method === undefined) { answered(msg); return }
    if (msg.id === undefined) {
      if (msg.method === 'initialized' && server.initialized && !server.greeted) server.greeted = true
      else complain('a notification Codex does not expect', msg)
      return
    }
    if (behaviour.silent) return
    const refused = refusal(msg, server)
    if (refused !== null && refused.expected !== true) complain(refused.why, msg)
    const not = refused ?? unwilling(msg)
    if (not !== null) { out({ id: msg.id, error: { code: not.code, message: not.why } }); return }
    const { result, then } = calls[msg.method](msg.params ?? {})
    out({ id: msg.id, result })
    then?.()
  }).on('close', () => { if (!behaviour.ignoresStop) process.exit(0) })
}
