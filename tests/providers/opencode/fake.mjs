#!/usr/bin/env node
// `opencode` acting neutral steps: its terminal, `opencode acp` on its pipes (speaks.mjs), and the runs that give one answer.
// Its shapes and what it refuses (rules.mjs) are written from OpenCode's documentation and source at v2.6.7, never from a run of it.
// Beyond what every stand-in does, `behaviour.json` may say:
//   signIn: 'credential' (default) | 'none'   asksUnknown: each turn opens with a request nobody knows
//   retries: each turn opens with a provider that failed once   subagent: each turn opens with one at work
//   errorName: the name a limit goes by (provider.rate-limit)   compactionFails: `/compact` does
import { readFileSync } from 'node:fs'
import { behaviour, complain, conversation, heard, sayVersion, started } from '../stage.mjs'
import { takeTerminal } from '../terminal.mjs'
import { modeOf } from './rules.mjs'
import { recorderOf } from './shapes.mjs'
import { serve } from './speaks.mjs'

const VERSION = behaviour.version ?? '2.6.7'
const argv = process.argv.slice(2)
const line = argv.join(' ')

const LEAKS = ['OPENCODE_SESSION_ID', 'OPENCODE_TERMINAL', 'OPENCODE_CLIENT', 'OPENCODE_PASSWORD', 'OPENCODE_SERVER_PASSWORD', 'OPENCODE_PRINT_LOGS']

const window = (percent) => ({ percent, limited: false, resetsAt: 1767225600000 })
const PRINTS = {
  'api GET /api/experimental/usage/limits --standalone': () =>
    JSON.stringify({ data: behaviour.signIn === 'none' ? null : { workspace: { id: 'wrk_1', usageURL: 'https://example.com' }, go: { rolling: window(12), weekly: window(30), monthly: window(8) }, budgets: [] } }),
}

/** The rules it was started with. Without any it asks nothing, which no mode of Apiary's allows. */
function configured() {
  const leaked = LEAKS.filter((name) => process.env[name] !== undefined)
  if (leaked.length > 0) complain('started as if inside another OpenCode', leaked)
  let config = {}
  try { config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}') } catch { complain('a configuration that is not JSON', null) }
  if (modeOf(config, 'build') === null && modeOf(config, 'plan') === null) complain('started with no rules, so nothing would ask', null)
  return config
}

/** A session that does not exist is made under `id` by the first message. */
function drawTerminal(id) {
  const parts = readFileSync(new URL('../../fixtures/opencode/screens.txt', import.meta.url), 'utf8').split(/^=== /m)
  const screen = (name) => parts.find((part) => part.startsWith(`${name}\n`)).slice(name.length + 1).trimEnd()
  const [above, below] = screen('idle').split(/^┃ $/m)
  /** The box grows with the message, and its edge stays under it. */
  const idle = (typed) => {
    const width = (process.stdout.columns ?? 80) - 3
    const rows = typed.split('\n').flatMap((row) => row.match(new RegExp(`.{1,${String(width)}}`, 'g')) ?? [''])
    const at = above.split('\n').length + rows.length - 1
    return `${above}${rows.map((row) => `┃ ${row}`).join('\n')}${below}\u001b[${String(at)};${String((rows.at(-1) ?? '').length + 3)}H`
  }
  heard({ kind: 'open', conversation: id, fresh: conversation(id) === null })
  takeTerminal({
    screens: { idle, working: screen('working'), permission: screen('permission') },
    recorder: recorderOf(() => id, process.cwd()),
  })
}

if (line === '--version') {
  started('other')
  sayVersion(`opencode v${VERSION}`)
} else if (PRINTS[line] !== undefined) {
  started('other')
  if (behaviour.silent) setInterval(() => {}, 1000)
  else process.stdout.write(`${PRINTS[line]()}\n`)
} else if (line === 'acp') {
  // Apiary runs its chats in the session's folder, and what it only asks from the person's home folder.
  const surface = process.cwd() === process.env.HOME ? 'other' : 'chat'
  started(surface)
  serve(configured(), { version: VERSION, surface })
} else if (/^--standalone --session ses_[A-Za-z0-9_]+$/.test(line)) {
  started('terminal')
  configured()
  drawTerminal(argv[2])
} else {
  started('other')
  complain('no such command, or one that would leave a shared server behind', argv)
  process.exit(2)
}
