// `opencode acp`: one process serves any number of sessions, and others may be on the same ones.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { answer, behaviour, change, complain, conversation, conversations, heard, lost, newTurn } from '../stage.mjs'
import { answerProblem, effectOf, modeOf, refusal } from './rules.mjs'
import { diffOf, forked, forkTitle, inputOf, newId, recorderOf, replayOf, shapeOf } from './shapes.mjs'

const PAGE = 100
const EFFORT_OF = 'anthropic/claude-sonnet-5-5'
const CHOICES = {
  model: [[EFFORT_OF, 'Anthropic / Claude Sonnet 5.5'], ['openrouter/meta/llama-5', 'OpenRouter / Llama 5'], ['opencode/free-one', 'OpenCode / Free One']],
  mode: [['build', 'Build'], ['plan', 'Plan']],
  effort: [['default', 'Default'], ['low', 'Low'], ['high', 'High'], ['thinking', 'Thinking']],
}
/** Without a sign-in it has only the models it hosts itself. */
if (behaviour.signIn === 'none') CHOICES.model = CHOICES.model.filter(([id]) => id.startsWith('opencode/'))
const FRESH = { model: CHOICES.model[0][0], mode: 'build', effort: 'default' }
const SUMMARY = 'What was said so far, in short.'
/** Newest first, as every id OpenCode makes falls as time goes on. */
const madeId = () => `ses_${(0xffff_ffff_ffff - Date.now()).toString(16).padStart(12, '0')}Ab${newId('x').slice(2, 14)}`

const configOptions = (chosen) => Object.entries(CHOICES)
  .filter(([id]) => id !== 'effort' || chosen.model === EFFORT_OF)
  .map(([id, choices]) => ({ id, name: id, category: id, type: 'select', currentValue: chosen[id], options: choices.map(([value, name]) => ({ value, name })) }))

const removeKept = (id) => { rmSync(join(process.env.APIARY_FAKE_STAGE, 'conversations', `${encodeURIComponent(id)}.json`), { force: true }) }
const keepsChosen = ({ id, cwd, chosen }) => { change(id, cwd, ({ turns }) => ({ turns, chosen })) }

/** `config`: the rules it was started with. `surface`: `other` for a run that only looks. */
export function serve(config, { version, surface }) {
  /** Sessions this process has open, and what it has asked. */
  const sessions = new Map()
  const questions = new Map()
  let asked = 0
  const server = {
    initialized: false,
    isOpen: (id) => sessions.has(id),
    busy: (id) => sessions.get(id).turn !== null,
    folderOf: (id) => conversation(id)?.cwd ?? null,
    offers: (id) => CHOICES[id]?.map(([value]) => value) ?? null,
  }

  const out = (msg) => { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`) }
  const update = (sessionId, u) => { out({ method: 'session/update', params: { sessionId, update: u } }) }
  const request = (method, params) => new Promise((resolve) => {
    asked += 1
    questions.set(asked, { method, params, resolve })
    out({ id: asked, method, params })
  })

  /** A session goes on with the model and the agent it had, whoever chose them. */
  function open(id, cwd, fresh) {
    sessions.get(id)?.turn?.stop()
    const session = { id, cwd, turn: null, refused: false, unprompted: fresh, chosen: { ...FRESH, ...conversation(id)?.chosen } }
    sessions.set(id, session)
    if (surface === 'chat') heard({ kind: 'open', conversation: id, fresh })
    return session
  }

  function actorOf(session, recorder) {
    return {
      ...recorder,
      refusalEndsTurn: true,
      ask: async (call, always) => {
        const action = { run: 'shell', edit: 'edit', read: 'read' }[call.does]
        if (effectOf([config], session.chosen.mode, action, call.subject) !== 'ask') complain('its rules would not have asked for this', call)
        const toolCallId = recorder.asked(call)
        const toolCall = { toolCallId, ...shapeOf(call), status: 'pending', locations: [], rawInput: inputOf(call), ...(call.does === 'edit' && { content: diffOf(call) }) }
        const options = [
          { optionId: 'once', kind: 'allow_once', name: 'Allow once' }, ...(always ? [{ optionId: 'always', kind: 'allow_always', name: 'Always allow' }] : []),
          { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
        ]
        const { outcome } = await request('session/request_permission', { sessionId: session.id, toolCall, options })
        if (outcome.outcome === 'cancelled' || outcome.optionId === 'reject') {
          recorder.refused()
          return 'deny'
        }
        recorder.allowed()
        return outcome.optionId === 'always' ? 'always' : 'allow'
      },
      question: async ({ text, choices }) => {
        const oneOf = choices.map((title, i) => ({ const: `c${String(i + 1)}`, title }))
        const { action, content } = await request('elicitation/create', {
          mode: 'form', sessionId: session.id, toolCallId: newId('call'), message: text,
          requestedSchema: { type: 'object', properties: { q: { type: 'string', oneOf }, q_custom: { type: 'string' } }, required: ['q'] },
        })
        return action === 'accept' ? content.q_custom ?? oneOf.find((o) => o.const === content.q).title : action
      },
      unknown: () => { update(session.id, { sessionUpdate: 'hologram_projected', beam: { of: 'light' } }) },
    }
  }

  async function opening(session) {
    if (behaviour.asksUnknown) await request('hologram/project', { sessionId: session.id })
    const retry = (value) => { update(session.id, { sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': value } }) }
    if (behaviour.retries) {
      retry({ attempt: 1, nextRetryAt: '2026-12-02T12:00:05.000Z', error: { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429 } })
      retry(null)
    }
    if (behaviour.subagent) {
      const _meta = { 'opencode/child-session': { id: 'ses_child', parentID: session.id, depth: 1, title: 'Look around' } }
      update(session.id, { sessionUpdate: 'tool_call', toolCallId: 'ses_child:call_1', name: 'grep', title: 'grep', kind: 'search', status: 'pending', locations: [], rawInput: {}, _meta })
      update(session.id, { sessionUpdate: 'tool_call_update', toolCallId: 'ses_child:call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'found' } }], rawOutput: { metadata: {} }, _meta })
    }
  }

  /** `/compact` is OpenCode's own command: a summary takes the place of what was said, and no turn is taken for it. */
  function compact(session) {
    const compactionId = newId('msg')
    const send = (u) => { update(session.id, { sessionUpdate: 'compaction_update', compactionId, ...u }) }
    send({ status: 'in_progress' })
    const end = behaviour.compactionFails
      ? { status: 'failed', summary: null, error: 'Compaction failed' }
      : { status: 'completed', summary: [{ type: 'text', text: SUMMARY }] }
    if (!behaviour.compactionFails) update(session.id, { sessionUpdate: 'compaction_summary_chunk', compactionId, content: { type: 'text', text: SUMMARY } })
    send(end)
    change(session.id, session.cwd, ({ turns }) => ({ turns: [...turns, { you: null, updates: [{ sessionUpdate: 'compaction_update', compactionId, ...end }] }] }))
    return { end: 'done' }
  }

  async function prompt(id, session, text) {
    heard({ kind: 'prompt', text })
    const mine = newTurn()
    session.turn = mine
    Object.assign(session, { refused: false, unprompted: false })
    let ended
    if (text.trim().split(/\s+/)[0] === '/compact') ended = compact(session)
    else {
      const recorder = recorderOf(() => session.id, session.cwd, (u) => { update(session.id, u) })
      recorder.began(text)
      await opening(session)
      ended = await answer(text, actorOf(session, recorder), mine)
      // A turn stopped over an open question ends its tool before itself, whenever the answer comes.
      recorder.refused()
    }
    session.turn = null
    session.refused = ended.end === 'refused'
    const fail = (error) => { out({ id, error }) }
    if (ended.end === 'limit') {
      const retryAfterMs = ended.resetsAtMs === null ? undefined : ended.resetsAtMs - Date.now()
      fail({ code: -32603, message: 'Rate limit exceeded', data: { service: 'session', errorName: behaviour.errorName ?? 'provider.rate-limit', status: 429, retryAfterMs } })
    } else if (ended.end === 'signed-out') fail({ code: -32000, message: 'provider authentication required' })
    else {
      update(session.id, { sessionUpdate: 'usage_update', used: 1540, size: 200000, cost: { amount: 0.012, currency: 'USD' } })
      const stopReason = { stopped: 'cancelled', refused: 'cancelled', unknown: 'evaporated' }[ended.end] ?? 'end_turn'
      out({ id, result: { stopReason, usage: { inputTokens: 1200, outputTokens: 340, totalTokens: 1540 }, _meta: {} } })
    }
  }

  function reopened({ sessionId, cwd }, replay) {
    const session = open(sessionId, cwd, false)
    if (replay) for (const u of replayOf(conversation(sessionId))) update(sessionId, u)
    return { configOptions: configOptions(session.chosen) }
  }
  function choose({ sessionId }, id, value) {
    const session = sessions.get(sessionId)
    session.chosen[id] = value
    keepsChosen(session)
    if (id === 'mode') heard({ kind: 'mode', mode: modeOf(config, value) })
    else heard(id === 'model' ? { kind: 'model', model: value } : { kind: 'effort', effort: value })
    return { configOptions: configOptions(session.chosen) }
  }
  function detach(sessionId) {
    sessions.get(sessionId)?.turn?.stop()
    sessions.delete(sessionId)
  }
  function list({ cwd, cursor }) {
    const all = conversations().filter((c) => cwd === undefined || c.cwd === cwd).sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    const from = Number(cursor ?? 0)
    const listed = all.slice(from, from + PAGE).map((c) => {
      const updatedAt = new Date(c.updatedAtMs).toISOString()
      return { sessionId: c.id, cwd: c.cwd, title: c.title ?? `New session - ${updatedAt}`, updatedAt }
    })
    const child = { sessionId: 'ses_child', cwd: process.cwd(), title: 'Look around', updatedAt: new Date().toISOString(), _meta: { 'opencode/child-session': { id: 'ses_child', parentID: 'ses_1', title: 'Look around' } } }
    return { sessions: [...listed, ...(behaviour.subagent ? [child] : [])], ...(all.length > from + PAGE && { nextCursor: String(from + PAGE) }) }
  }

  const calls = {
    initialize: () => {
      server.initialized = true
      return {
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true, mcpCapabilities: { http: true, sse: false }, promptCapabilities: { embeddedContext: true, image: true },
          sessionCapabilities: { additionalDirectories: {}, close: {}, delete: {}, fork: {}, list: {}, resume: {} }, _meta: { 'opencode/child-session-updates': true },
        },
        authMethods: [{ id: 'opencode-login', name: 'Login with opencode', description: 'Run `opencode auth login` in the terminal' }],
        agentInfo: { name: 'OpenCode', version }, _meta: { steering: { supported: true } },
      }
    },
    authenticate: () => ({}),
    'session/new': ({ cwd }) => {
      const session = open(madeId(), cwd, true)
      keepsChosen(session)
      return { sessionId: session.id, configOptions: configOptions(session.chosen) }
    },
    'session/load': (params) => reopened(params, true),
    'session/resume': (params) => reopened(params, false),
    'session/fork': ({ sessionId, cwd }) => {
      const { turns, title, chosen } = conversation(sessionId)
      const id = madeId()
      change(id, cwd, () => ({ turns: forked(turns), title: forkTitle(title), chosen }))
      const session = open(id, cwd, true)
      // Only a session made by `session/new` is thrown away unused.
      session.unprompted = false
      return { sessionId: id, configOptions: configOptions(session.chosen) }
    },
    'session/list': list,
    'session/set_config_option': (params) => choose(params, params.configId, params.value),
    'session/set_mode': (params) => { choose(params, 'mode', params.modeId); return {} },
    'session/close': ({ sessionId }) => {
      const unused = sessions.get(sessionId)?.unprompted === true && conversation(sessionId)?.turns.length === 0
      detach(sessionId)
      if (unused) removeKept(sessionId)
      return {}
    },
    'session/delete': ({ sessionId }) => { detach(sessionId); removeKept(sessionId); return {} },
    '_session/steering': ({ sessionId, prompt: blocks }) => {
      if (sessions.get(sessionId).turn === null) return { outcome: 'promptRequired', reason: 'noRunningTurn' }
      heard({ kind: 'prompt', text: blocks.map((b) => b.text ?? '').join('') })
      return { outcome: 'injected' }
    },
  }
  const ATTACHES = ['session/new', 'session/load', 'session/resume', 'session/fork']

  const answered = (msg) => {
    const question = questions.get(msg.id)
    if (question === undefined) { complain('an answer to a question that was not asked', msg); return }
    questions.delete(msg.id)
    const problem = answerProblem(question, msg)
    if (problem !== null) complain(problem, msg)
    else question.resolve(msg.result ?? null)
  }
  const hear = (msg) => {
    const { id, method, params } = msg
    if (method === undefined) { answered(msg); return }
    const why = refusal(msg, server)
    if (why !== null) {
      if (!ATTACHES.includes(method) || !lost(params?.sessionId)) complain(why.why, msg)
      if (id !== undefined) out({ id, error: { code: why.code, message: why.why, ...(why.data !== undefined && { data: why.data }) } })
      return
    }
    if (method === 'session/cancel') {
      heard({ kind: 'stop' })
      const { turn, refused } = sessions.get(params.sessionId)
      // A refused question ends the turn: the cancel behind it finds none.
      if (turn === null && !refused) complain('nothing to stop', msg)
      turn?.stop()
    } else if (behaviour.silent) return
    else if (method === 'session/prompt') void prompt(id, sessions.get(params.sessionId), params.prompt.map((b) => b.text ?? '').join(''))
    else {
      const result = calls[method](params)
      out({ id, result })
      if (ATTACHES.includes(method)) update(result.sessionId ?? params.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Compact the session' }] })
    }
  }

  createInterface({ input: process.stdin }).on('line', (text) => { hear(JSON.parse(text)) }).on('close', () => { if (!behaviour.ignoresStop) process.exit(0) })
}
