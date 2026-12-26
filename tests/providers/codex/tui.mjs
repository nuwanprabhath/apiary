// `codex` in a terminal: the hand-written screens, and a conversation that is on disk from its first message on. Its
// arguments are those of tui/src/cli.rs at rust-v0.180.0, as Apiary may use them; nothing here was seen in a real one.
import { readFileSync } from 'node:fs'
import { change, complain, conversation, heard, keep, lost } from '../stage.mjs'
import { takeTerminal } from '../terminal.mjs'
import { finished, newId, toolItem, userMessage } from './shapes.mjs'

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
/** Without `--no-daemon` it would leave a shared server behind; without a reviewer Codex may answer for the person. */
const ARGS = new RegExp(`^(?:resume (${UUID}) )?--no-daemon -s (?:read-only|workspace-write) -a on-request -c approvals_reviewer="(?:user|auto_review)"(?: -m \\S+)?(?: -c model_reasoning_effort="[a-z]+")?$`)

export const isTerminal = (argv) => argv.length === 0 || argv[0] === 'resume' || argv[0].startsWith('--no-')

function screens() {
  const parts = readFileSync(new URL('../../fixtures/codex/screens.txt', import.meta.url), 'utf8').split(/^=== /m)
  const screen = (name) => parts.find((part) => part.startsWith(`${name}\n`)).slice(name.length + 1).trimEnd()
  const [above, below] = screen('idle').split('› Ask Codex to do anything')
  /** The box grows with the message, and the line under it stays under it. */
  const idle = (typed) => {
    const width = (process.stdout.columns ?? 80) - 3
    const rows = typed.split('\n').flatMap((line) => line.match(new RegExp(`.{1,${String(width)}}`, 'g')) ?? [''])
    const row = above.split('\n').length + rows.length - 1
    return `${above}› ${rows.join('\n  ')}${below}\u001b[${String(row)};${String((rows.at(-1) ?? '').length + 3)}H`
  }
  return { idle, working: screen('working'), permission: screen('permission') }
}

function refuse(why, argv) {
  process.stderr.write(`Error: ${why}\n`)
  if (argv !== null) complain(why, argv)
  process.exit(1)
}

export function drawTerminal(argv) {
  const args = ARGS.exec(argv.join(' '))
  if (args === null) refuse('a terminal started in a way Apiary may not', argv)
  let id = args[1] ?? null
  if (id !== null && conversation(id) === null) refuse(`No saved session found with ID ${id}`, lost(id) ? null : argv)
  if (id !== null) heard({ kind: 'open', conversation: id, fresh: false })

  const cwd = process.cwd()
  const add = (item) => { change(id, cwd, ({ turns }) => ({ turns: [...turns.slice(0, -1), { ...turns.at(-1), items: [...turns.at(-1).items, item] }] })) }
  const message = (type, more) => { add({ type, id: 'said', ...more }) }
  takeTerminal({
    screens: screens(),
    recorder: {
      // It never says which conversation it is on.
      began: (text) => {
        if (id === null) { id = newId(); heard({ kind: 'open', conversation: id, fresh: true }) }
        keep(id, cwd, { you: text, items: [userMessage(text)] })
      },
      ended: () => {},
      say: (text) => { message('agentMessage', { text, phase: 'final_answer' }) },
      think: (text) => { message('reasoning', { summary: [text], content: [] }) },
      tool: (call, result, failed) => { add(finished(toolItem(call, cwd, 'said'), result, failed)) },
    },
  })
}
