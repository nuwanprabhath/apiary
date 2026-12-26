#!/usr/bin/env node
// `echo`, a program that exists only here. It speaks neither of the real agents' formats: one plain JSON object a line,
// with one verb in it. It picks its own ids, which are no UUIDs and no file names (`ses:nest/0001`), and takes one
// message at a time. A refusal ends the turn.
//   in:  { open: id | null }  { say }  { answer: n, with }  { stop: true }
//   out: { opened, turns }  { piece }  { thought }  { ran, of, failed }  { ask, does, subject, always }  { choose, text, choices }  { end }
// `list` and `load <id>` print what it keeps. `terminal` takes `--open <id>`, `--fork <id>` or `--begin <id>` (what the
// conversation its first message makes is called), and `--mode`, `--model` and `--effort`.
import { createInterface } from 'node:readline'
import { answer, behaviour, change, complain, conversation, conversations, heard, keep, newTurn, sayVersion, started } from '../stage.mjs'
import { takeTerminal } from '../terminal.mjs'

const VERSION = behaviour.version ?? '0.3.0'
const VERBS = ['open', 'say', 'answer', 'stop']

const out = (o) => { process.stdout.write(`${JSON.stringify(o)}\n`) }
const nextId = () => `ses:nest/${String(conversations().length + 1).padStart(4, '0')}`
let on = null
let turn = null
let asked = 0
const questions = new Map()

const ask = (question) => {
  asked += 1
  const n = asked
  return new Promise((resolve) => { questions.set(n, resolve); out({ ...question(n) }) })
}

const actor = {
  refusalEndsTurn: true,
  say: (text) => { out({ piece: text }) },
  think: (text) => { out({ thought: text }) },
  tool: (call, result, failed) => { out({ ran: result, of: call, failed }) },
  ask: (call, always) => ask((n) => ({ ask: n, ...call, always })),
  question: ({ text, choices }) => ask((n) => ({ choose: n, text, choices })),
  unknown: () => { out({ hologram: 'a kind of its own' }) },
}

const verbs = {
  open: (id) => {
    if (on !== null) { complain('one process, one conversation', { open: id }); return }
    if (id !== null && conversation(id) === null) { out({ error: `no conversation ${id}` }); return }
    on = id ?? nextId()
    keep(on, process.cwd())
    heard({ kind: 'open', conversation: on, fresh: id === null })
    if (!behaviour.silent) out({ opened: on, turns: conversation(on).turns })
  },
  say: async (text) => {
    if (on === null || turn !== null) { complain(on === null ? 'nothing is open' : 'it is still answering', { say: text }); return }
    heard({ kind: 'prompt', text })
    const mine = newTurn()
    turn = mine
    const ended = await answer(text, actor, mine)
    turn = null
    questions.clear()
    keep(on, process.cwd(), { you: text, agent: mine.said })
    out(ended.end === 'limit' ? { end: 'limit', until: ended.resetsAtMs } : { end: ended.end === 'unknown' ? 'evaporated' : ended.end })
  },
  answer: (n, { with: given }) => {
    const waiting = questions.get(n)
    if (waiting === undefined) { complain('no such question', { answer: n }); return }
    questions.delete(n)
    waiting(given)
  },
  stop: () => {
    if (turn === null) { complain('nothing to stop', { stop: true }); return }
    heard({ kind: 'stop' })
    turn.stop()
  },
}

function chat() {
  started('chat')
  createInterface({ input: process.stdin }).on('line', (line) => {
    const msg = JSON.parse(line)
    const verb = VERBS.filter((v) => v in msg)
    if (verb.length !== 1) complain('one verb a line', msg)
    else void verbs[verb[0]](msg[verb[0]], msg)
  }).on('close', () => { if (!behaviour.ignoresStop) process.exit(0) })
}

const LINES = '\n\n> '
const SCREENS = { idle: `echo is at rest${LINES}`, working: `echo is at work${LINES}`, permission: `echo asks: may it?${LINES}` }

function terminal(flags) {
  const given = (flag) => (flags.includes(flag) ? flags[flags.indexOf(flag) + 1] : null)
  for (const kind of ['mode', 'model', 'effort']) if (given(`--${kind}`) !== null) heard({ kind, [kind]: given(`--${kind}`) })
  const [open, parent] = [given('--open'), given('--fork')]
  // One Apiary picked is made by its first message, whenever that comes.
  const picked = given('--begin') ?? (open?.includes('picked') && conversation(open) === null ? open : null)
  for (const id of [open, parent]) {
    if (id !== null && id !== picked && conversation(id) === null) { complain('no such conversation', flags); process.exit(1) }
  }
  let id = picked === null ? open : null
  if (id !== null) heard({ kind: 'open', conversation: id, fresh: false })
  let asked = ''
  takeTerminal({
    screens: SCREENS,
    recorder: {
      began: (text) => {
        asked = text
        if (id !== null) return
        id = picked ?? nextId()
        change(id, process.cwd(), () => ({ turns: parent === null ? [] : conversation(parent).turns }))
        heard({ kind: 'open', conversation: id, fresh: true })
      },
      ended: (turn) => { keep(id, process.cwd(), { you: asked, agent: turn.said }) },
      say: () => {}, think: () => {}, tool: () => {}, unknown: () => {},
    },
  })
}

const [first, ...rest] = process.argv.slice(2)
if (first === undefined) chat()
else if (first === 'terminal') { started('terminal'); terminal(rest) } else {
  started('other')
  if (first === '--version') sayVersion(`echo ${VERSION}`)
  else if (first === 'list') process.stdout.write(JSON.stringify(conversations()))
  else if (first === 'load' && conversation(rest[0]) !== null) process.stdout.write(JSON.stringify(conversation(rest[0])))
  else process.exitCode = 1
}
