#!/usr/bin/env node
// A stand-in for `agy`, so no test reaches the real one. It replays what was recorded in
// tests/fixtures/agy/ (ids, paths and addresses there are made up); `by-hand-*` files are written, not recorded.
//   FAKE_AGY_SAMPLE  which acp-*.jsonl `acp` replays, without "acp-" and ".jsonl"
//   FAKE_AGY_PACE    the longest pause kept between two recorded messages, in ms (default 0)
//   FAKE_AGY_MUTE    it never answers, and draws its terminal all the same
//   FAKE_AGY_STAYS   SIGTERM does not end it
//   APIARY_FAKE_AGY_LOG  a file each line Apiary sends is appended to, as it arrived (the e2e checks what agy was told)
import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const DEFAULT_SAMPLE = 'permission-allow-deny-command'
const METHOD_NOT_FOUND = -32601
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

/**
 * Replays one recording. Each message from Apiary moves it to the matching recorded one, and what the
 * agent then said is sent up to the next message Apiary has to send. A setting Apiary sends that the
 * recording lacks is answered as it was elsewhere in it, so the order of the start-up calls is free.
 */
function replayAcp(sample) {
  const script = recorded(`acp-${sample}.jsonl`).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const pace = Number(process.env.FAKE_AGY_PACE ?? 0)
  const ids = new Map() // recorded request id -> Apiary's
  let session = null // [recorded id, the id Apiary uses]
  const openPrompts = new Set()
  let at = 0
  let work = Promise.resolve()

  const send = (msg) => {
    const text = JSON.stringify(msg)
    process.stdout.write(`${session ? text.replaceAll(session[0], session[1]) : text}\n`)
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

  const answerElsewhere = ({ id, method }) => {
    if (method === 'session/cancel') {
      for (const open of openPrompts) send({ jsonrpc: '2.0', id: open, result: { stopReason: 'cancelled' } })
      openPrompts.clear()
    }
    if (id === undefined) return
    // agy takes any setting, whether or not this conversation was recorded with it.
    const setting = method === 'session/set_mode' || method === 'session/set_config_option'
    const asked = script.find((entry) => entry.dir === '>' && entry.msg.method === method)
    const answer = asked && script.find((entry) => entry.dir === '<' && entry.msg.method === undefined && entry.msg.id === asked.msg.id)
    send(answer ? { ...answer.msg, id } : setting ? { jsonrpc: '2.0', id, result: {} } : { jsonrpc: '2.0', id, error: { code: METHOD_NOT_FOUND, message: 'Method not found' } })
  }

  const hear = async (msg) => {
    const i = find(msg.method)
    if (i === -1) return answerElsewhere(msg)
    const was = script[i].msg
    if (msg.id !== undefined && msg.method !== undefined) ids.set(was.id, msg.id)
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
else if (first === undefined || first.startsWith('--conversation')) drawTerminal()
else fail(`nothing recorded to replay for ${first}`)
