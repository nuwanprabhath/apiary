// A stand-in's program in a terminal: it draws the provider's recorded screens, takes what is typed up to Enter as a
// message, and acts the next scripted turn. A question is answered yes by Enter, as the highlighted choice is.
import { answer, heard, newTurn } from './stage.mjs'

const CTRL_C = '\u0003'
const PASTE = ['\u001b[200~', '\u001b[201~']

/**
 * `screens`: idle (its cursor left in the message box; or a function of what is typed, for a box that grows with it), working, permission. `recorder` keeps what is said (the actor's `say`, `think` and `tool`), and
 * hears `began(text)` and `ended()` around each turn. `commands`: what a message starting so does instead of a turn.
 */
export function takeTerminal({ screens, recorder, commands = {} }) {
  let typed = ''
  let confirm = null
  let busy = false
  let drawn = 'idle'
  const draw = (name) => {
    drawn = name
    recorder.shows?.(name)
    const grows = typeof screens[name] === 'function'
    const screen = grows ? screens[name](typed) : `${screens[name]}${name === 'idle' ? typed : ''}`
    process.stdout.write(`\u001b[H\u001b[2J${screen.replaceAll('\n', '\r\n')}`)
  }
  const actor = {
    ...recorder,
    ask: async (call) => {
      recorder.asked?.(call)
      const yes = new Promise((resolve) => { confirm = resolve })
      draw('permission')
      await yes
      draw('working')
      return 'allow'
    },
  }
  const enter = async (text) => {
    heard({ kind: 'prompt', text })
    const command = commands[text.split(' ', 1)[0]]
    if (command !== undefined) { command(text); return }
    busy = true
    recorder.began(text)
    draw('working')
    const turn = newTurn()
    await answer(text, actor, turn)
    recorder.ended(turn)
    busy = false
    draw('idle')
  }

  // Ready for keys before the first screen says so.
  process.stdin.setRawMode?.(true)
  process.on('SIGCONT', () => { heard({ kind: 'continued' }) })
  process.stdout.on('resize', () => { draw(drawn) })
  process.stdout.write('\u001b[?1049h')
  draw('idle')
  process.stdin.on('data', (data) => {
    for (const key of PASTE.reduce((text, mark) => text.replaceAll(mark, ''), data.toString())) {
      if (key === CTRL_C) { process.stdout.write('\u001b[?1049l'); process.exit(0) }
      if (key !== '\r') {
        typed += key
        if (drawn === 'idle' && typeof screens.idle === 'string') process.stdout.write(key)
        continue
      }
      const text = typed
      typed = ''
      if (confirm !== null) { const yes = confirm; confirm = null; yes() } else if (text !== '' && !busy) void enter(text)
    }
    if (drawn === 'idle' && typeof screens.idle === 'function') draw('idle')
  }).on('end', () => { process.exit(0) })
}
