#!/usr/bin/env node
// A stand-in for `agy`, so no test reaches the real one. It replays what was recorded in
// tests/fixtures/agy/ (ids, paths and addresses there are made up); `by-hand-*` files are written, not recorded.
//   FAKE_AGY_SAMPLE  which acp-*.jsonl `acp` replays, without "acp-" and ".jsonl"
//   FAKE_AGY_PACE    the longest pause kept between two recorded messages, in ms (default 0)
//   FAKE_AGY_MUTE    it never answers, and draws its terminal all the same
//   FAKE_AGY_STAYS   SIGTERM does not end it
//   APIARY_FAKE_AGY_LOG  a file each line Apiary sends is appended to, as it arrived (the e2e checks what agy was told)
//   FAKE_AGY_STATE   a folder: `complaints` gets every message the real agy would refuse (a test asserts
//                    there are none), `sessions` the conversations made, which a later process then has
// What it refuses is in fake-agy-rules.mjs.
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { answerProblem, keptBy, offeredBy, otherWay, refusal, wayOf } from './fake-agy-rules.mjs'

const DEFAULT_SAMPLE = 'permission-allow-deny-command'
const CTRL_C = '\u0003'

const [first, second] = process.argv.slice(2)

function fail(why) {
  process.stderr.write(`fake-agy: ${why}\n`)
  process.exit(1)
}

function recorded(name) {
  try {
    return readFileSync(new URL(`agy/${name}`, import.meta.url), 'utf8')
  } catch {
    return fail(`tests/fixtures/agy/${name} has not been recorded`)
  }
}

const parsed = (name) => recorded(name).split('\n').filter(Boolean).map((line) => JSON.parse(line))

function store(name, line) {
  const folder = process.env.FAKE_AGY_STATE
  if (!folder) return
  mkdirSync(folder, { recursive: true })
  appendFileSync(join(folder, name), `${line}\n`)
}

function storedSessions() {
  try {
    return readFileSync(join(process.env.FAKE_AGY_STATE ?? '', 'sessions'), 'utf8').split('\n')
  } catch {
    return []
  }
}

function complain(why, msg) {
  store('complaints', JSON.stringify({ why, sent: msg }))
  process.stderr.write(`fake-agy refuses: ${why}\n`)
}

/**
 * Replays one recording. Each message from Apiary moves it to the matching recorded one, and what the
 * agent then said is sent up to the next message Apiary has to send. A setting Apiary sends that the
 * recording lacks is answered as it was elsewhere in it, so the order of the start-up calls is free.
 * A message the real agy would refuse is refused and recorded, and moves nothing. An answer to a
 * question takes the turn the way it says, whichever way the recording went.
 */
function replayAcp(sample) {
  const script = parsed(`acp-${sample}.jsonl`)
  const pace = Number(process.env.FAKE_AGY_PACE ?? 0)
  const ids = new Map() // recorded request id -> Apiary's
  let session = null // [recorded id, the id Apiary uses]
  const openPrompts = new Set()
  const questions = new Map() // id -> a request of agy's still to be answered
  const opening = new Map() // Apiary's request id -> the session it loads, or null for a new one
  const open = new Set()
  const recordedSessions = new Set(keptBy(script))
  const agy = {
    initialized: false,
    offers: offeredBy(parsed(`acp-${DEFAULT_SAMPLE}.jsonl`)),
    isOpen: (id) => open.has(id),
    isKept: (id) => recordedSessions.has(id) || storedSessions().includes(id),
  }
  let at = 0
  let work = Promise.resolve()

  const opened = (msg) => {
    if (!opening.has(msg.id)) return
    const id = opening.get(msg.id) ?? msg.result?.sessionId
    opening.delete(msg.id)
    if (msg.result === undefined) return
    open.add(id)
    store('sessions', id)
  }

  const send = (msg) => {
    const written = JSON.stringify(msg)
    const text = session ? written.replaceAll(session[0], session[1]) : written
    const sent = JSON.parse(text)
    if (sent.method === undefined) opened(sent)
    else if (sent.id !== undefined) questions.set(sent.id, sent)
    process.stdout.write(`${text}\n`)
  }

  const speak = async () => {
    for (; at < script.length && script[at].dir !== '>'; at++) {
      const { t, msg, exit } = script[at]
      const pause = Math.min(pace, t - (script[at - 1]?.t ?? t))
      if (pause > 0) await new Promise((done) => setTimeout(done, pause))
      if (exit !== undefined) process.exit(exit)
      if (msg.method === undefined) {
        const id = ids.get(msg.id)
        if (id === undefined) continue
        openPrompts.delete(id)
        send({ ...msg, id })
      } else send(msg)
    }
  }

  /** Where this message is in the recording: not past the next prompt, so no turn is skipped by a setting. */
  const find = (method) => {
    for (let i = at; i < script.length; i++) {
      if (script[i].dir !== '>') continue
      if (script[i].msg.method === method) return i
      if (script[i].msg.method === 'session/prompt') return -1
    }
    return -1
  }

  const refusedThere = (id) => script.some((entry) => entry.dir === '<' && entry.msg.id === id && entry.msg.error !== undefined)

  const endPrompts = (stopReason) => {
    for (const id of openPrompts) send({ jsonrpc: '2.0', id, result: { stopReason } })
    openPrompts.clear()
  }

  const answered = async (msg) => {
    const asked = questions.get(msg.id)
    if (asked === undefined) return complain('an answer to a question that was not asked', msg)
    questions.delete(msg.id)
    const problem = answerProblem(asked, msg)
    if (problem !== null) complain(problem, msg)
    const way = wayOf(asked, msg.result)
    if (way === 'stop') return
    const i = find(undefined)
    if (i !== -1) at = i + 1
    if (i !== -1 && wayOf(asked, script[i].msg.result) === way) return speak()
    while (at < script.length && script[at].dir !== '>') at++
    for (const update of otherWay(asked, way)) send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: asked.params.sessionId, update } })
    endPrompts('end_turn')
  }

  const answerElsewhere = ({ id, method }) => {
    if (method === 'session/cancel') endPrompts('cancelled')
    if (id === undefined) return
    // agy takes a setting it offers, whether or not this conversation was recorded with it.
    const setting = method === 'session/set_mode' || method === 'session/set_config_option' || method === 'session/load'
    const asked = script.find((entry) => entry.dir === '>' && entry.msg.method === method)
    const answer = asked && script.find((entry) => entry.dir === '<' && entry.msg.method === undefined && entry.msg.id === asked.msg.id)
    send(answer ? { ...answer.msg, id } : setting ? { jsonrpc: '2.0', id, result: {} } : { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })
  }

  const hear = async (msg) => {
    if (msg.method === undefined) return answered(msg)
    const refused = refusal(msg, agy)
    const i = find(msg.method)
    if (refused !== null) {
      complain(refused.why, msg)
      // Where the real one refused it too, its own words are replayed, which keeps the place in the recording.
      if (i === -1 || !refusedThere(script[i].msg.id)) {
        if (msg.id !== undefined) send({ jsonrpc: '2.0', id: msg.id, error: { code: refused.code, message: refused.why } })
        return
      }
    }
    if (msg.method === 'initialize') agy.initialized = true
    if (msg.method === 'session/new' || msg.method === 'session/load') opening.set(msg.id, msg.params?.sessionId ?? null)
    if (i === -1) return answerElsewhere(msg)
    const was = script[i].msg
    if (msg.id !== undefined) ids.set(was.id, msg.id)
    if (msg.method === 'session/prompt') openPrompts.add(msg.id)
    if (was.params?.sessionId && msg.params?.sessionId) session = [was.params.sessionId, msg.params.sessionId]
    if (msg.method === 'session/new') {
      const made = script.find((entry) => entry.dir === '<' && entry.msg.method === undefined && entry.msg.id === was.id)
      if (made?.msg.result?.sessionId) session = [made.msg.result.sessionId, randomUUID()]
    }
    at = i + 1
    await speak()
  }

  createInterface({ input: process.stdin }).on('line', (line) => {
    if (process.env.APIARY_FAKE_AGY_LOG) appendFileSync(process.env.APIARY_FAKE_AGY_LOG, `${line}\n`)
    work = work.then(() => hear(JSON.parse(line)))
  }).on('close', () => { void work.then(() => process.exit(0)) })
}

/** Draws the recorded screens: Enter sends what was typed, which brings the permission question; Enter again allows it. */
function drawTerminal() {
  const screens = new Map(recorded('terminal-idle-working-permission.txt').split(/^=== /m).filter(Boolean).map((part) => {
    const [head, ...rows] = part.split('\n')
    return [head.replace(/^work\/| t=.*$/g, ''), rows.join('\r\n')]
  }))
  const draw = (name) => { process.stdout.write(`\u001b[H\u001b[2J${screens.get(name)}`) }
  const after = { idle: ['working-1', 'permission'], permission: ['tool-running', 'after'], after: ['working-1', 'permission'] }
  let now = 'idle'
  process.stdout.write('\u001b[?1049h')
  draw(now)
  process.stdin.setRawMode?.(true)
  process.stdin.on('data', (data) => {
    const typed = data.toString()
    if (typed.includes(CTRL_C)) {
      process.stdout.write('\u001b[?1049l')
      process.exit(0)
    }
    if (!typed.includes('\r')) return
    const [busy, next] = after[now]
    draw(busy)
    now = next
    setTimeout(() => draw(next), Number(process.env.FAKE_AGY_PACE ?? 0))
  })
}

if (process.env.FAKE_AGY_STAYS) process.on('SIGTERM', () => {})
if (process.env.FAKE_AGY_MUTE && ['acp', 'usage', '--version'].includes(first)) setInterval(() => { if (process.ppid === 1) process.exit() }, 200)
else if (first === '--version') process.stdout.write('1.6.3\n')
else if (first === 'usage' && second === '--json') process.stdout.write(recorded('usage.json'))
else if (first === 'acp') replayAcp(process.env.FAKE_AGY_SAMPLE ?? DEFAULT_SAMPLE)
else if (first === '--conversation' && !second) {
  complain('--conversation needs an id', process.argv.slice(2))
  fail('--conversation needs an id')
} else if (first === undefined || first.startsWith('--conversation')) drawTerminal()
else fail(`nothing recorded to replay for ${first}`)
