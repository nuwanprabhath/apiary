// What every provider's stand-in shares: the turns it acts, the holds it waits at, and what it was asked.
// `installFake.ts` is the test's side of this folder. A stand-in turns the neutral steps into its own format, and
// complains of anything the real program would refuse.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = process.env.APIARY_FAKE_STAGE ?? ''
const at = (...parts) => join(DIR, ...parts)
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const linesOf = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

/** `version`, `ignoresStop`, `silent`, `broken`: how the test wants this program to behave. */
export const behaviour = existsSync(at('behaviour.json')) ? readJson(at('behaviour.json')) : {}

export const heard = (record) => { appendFileSync(at('heard.jsonl'), `${JSON.stringify(record)}\n`) }
export const complain = (why, sent) => { appendFileSync(at('complaints.jsonl'), `${JSON.stringify({ why, sent })}\n`) }

/** Called first by every stand-in. `surface`: chat, terminal, or other for a run that gives one answer. */
export function started(surface) {
  const beside = linesOf(at('heard.jsonl')).filter((r) => r.kind === 'start' && isAlive(r.pid)).map((r) => r.pid)
  heard({ kind: 'start', surface, pid: process.pid, argv: process.argv.slice(2), env: process.env, cwd: process.cwd(), beside })
  if (behaviour.ignoresStop) {
    process.on('SIGTERM', () => {})
    // Its input ending does not end it either.
    setInterval(() => {}, 1000)
  }
  // Nothing a test forgot outlives it.
  setInterval(() => { if (process.ppid === 1 && !behaviour.outside) process.exit() }, 500).unref()
}

/** Answers `--version` as the test wants: `line`, a failure, or never. */
export function sayVersion(line) {
  if (behaviour.silent) { setInterval(() => {}, 1000); return }
  if (behaviour.broken) process.exitCode = 1
  else process.stdout.write(`${line}\n`)
}

// --- The conversations the program keeps ---

/** An id may hold anything, "/" too: `installFake.ts` names the same files. */
const nameOf = (id) => encodeURIComponent(id)
const fileOf = (id) => at('conversations', `${nameOf(id)}.json`)
export const conversations = () => readdirSync(at('conversations')).sort().map((f) => readJson(at('conversations', f)))
export const conversation = (id) => (existsSync(fileOf(id)) ? readJson(fileOf(id)) : null)
/** The person deleted it: asking for it is no mistake. */
export const lost = (id) => existsSync(at('lost', nameOf(id)))

/** Changes one of them on disk, made first when it is new. */
export function change(id, cwd, edit) {
  mkdirSync(at('conversations'), { recursive: true })
  const before = conversation(id) ?? { id, cwd, title: null, turns: [] }
  // Whole or not at all: a terminal is killed while it writes.
  const next = at(`${process.pid}.tmp`)
  writeFileSync(next, JSON.stringify({ ...before, updatedAtMs: Date.now(), ...edit(before) }))
  renameSync(next, fileOf(id))
}
export const keep = (id, cwd, turn = null) => { change(id, cwd, ({ turns }) => ({ turns: turn === null ? turns : [...turns, turn] })) }

// --- Acting a turn ---

/** The next scripted turn, taken by a rename so two processes never act the same one; an answer to `text` when there is none. */
function claimTurn(text) {
  for (const name of readdirSync(at('turns')).filter((f) => f.endsWith('.json')).sort()) {
    const taken = at('turns', `${name}.taken`)
    try { renameSync(at('turns', name), taken) } catch { continue }
    return readJson(taken)
  }
  return [{ say: `Heard: ${text}` }]
}

/** One turn under way; `stop` ends it at the step it is on. */
export function newTurn() {
  const turn = { stopped: false, said: '', stop: () => {} }
  turn.whenStopped = new Promise((resolve) => { turn.stop = () => { turn.stopped = true; resolve(null) } })
  return turn
}

async function released(name, turn) {
  heard({ kind: 'holding', at: name })
  while (!turn.stopped && !existsSync(at('holds', name))) await new Promise((done) => setTimeout(done, 5))
}

async function actStep(step, actor, turn) {
  if ('say' in step) {
    turn.said += step.say
    await actor.say(step.say)
  } else if ('think' in step) await actor.think(step.think)
  else if ('tool' in step) await actor.tool(step.tool, step.result, step.failed === true)
  else if ('hold' in step) await released(step.hold, turn)
  else if ('unknownOutput' in step) await actor.unknown()
  else if ('askPermission' in step) {
    // Null when the turn was stopped with the question open.
    const answer = await Promise.race([actor.ask(step.askPermission, step.offersAlways === true), turn.whenStopped])
    if (answer === null) return null
    heard({ kind: 'permission', answer })
    if (answer === 'deny' && actor.refusalEndsTurn) return { end: 'refused' }
    return actSteps(answer === 'deny' ? step.onDeny : step.onAllow, actor, turn)
  } else if ('askQuestion' in step) {
    const answer = await Promise.race([actor.question(step.askQuestion), turn.whenStopped])
    if (answer !== null) heard({ kind: 'answer', text: answer })
  } else if ('crash' in step) {
    await actor.beforeCrash?.()
    process.exit(step.crash)
  } else if ('limit' in step) return { end: 'limit', resetsAtMs: step.limit.resetsAtMs }
  else if ('signedOut' in step) return { end: 'signed-out' }
  else if ('unknownEnd' in step) return { end: 'unknown' }
  else throw new Error(`This stand-in cannot act ${JSON.stringify(step)}`)
  return null
}

async function actSteps(steps, actor, turn) {
  for (const step of steps) {
    const end = await actStep(step, actor, turn)
    if (turn.stopped) return { end: 'stopped' }
    if (end !== null) return end
  }
  return null
}

/** Acts the next scripted turn as the answer to `text`, and says how it ended. */
export async function answer(text, actor, turn) {
  return await actSteps(claimTurn(text), actor, turn) ?? { end: 'done' }
}
