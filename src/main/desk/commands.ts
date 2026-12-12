import { asSessionId } from '@shared/domain/ids'
import { ignoreErrors } from '@shared/ignoreErrors'
import { cardsWaiting } from './approvals'
import type { DeskParts, DeskPiece } from './deskPiece'

const STATUS = /^[/!]?status$/i
const PAUSE = /^pause\s+(\d{1,3})\s*(m|min|h|hr)?$/
const TITLE_MAX = 80
const SESSION_STATUS_TEXT = { working: 'working', waiting: 'waiting for you', idle: 'idle', stopped: 'stopped', unknown: 'not watched' } as const

function howLong(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${String(minutes)} min`
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`
}

/** `status` in the channel lists what runs and waits; `stop` in a task's thread interrupts its sessions and residents. */
export const commands: DeskPiece = ({ bridge, driver, residents, proactive }: DeskParts) => {
  const reply = async (thread: string, text: string): Promise<void> => {
    try { await bridge.post(thread, text) } finally { await bridge.finish(thread) }
  }

  /** The proactive commands; null when the text is none of them. */
  const proactiveCommand = (text: string): ((thread: string) => Promise<void>) | null => {
    const t = text.trim().toLowerCase()
    const pause = PAUSE.exec(t)
    const known = t === 'off today' || t === 'back' || t === 'brief' || t === 'goals' || pause !== null
    if (!known) return null
    return async (thread) => {
      if (proactive === null) { await reply(thread, 'Proactive mode is off.'); return }
      if (t === 'off today') { proactive.setOffToday(true); await reply(thread, 'Off today: I will hold everything but urgent.') }
      else if (t === 'back') { proactive.setOffToday(false); await reply(thread, 'Back: I will offer again.') }
      else if (t === 'brief') { await proactive.brief(); await bridge.finish(thread) }
      else if (t === 'goals') {
        const goals = proactive.goals()
        await reply(thread, goals.length === 0 ? 'No goals yet.' : goals.map((g) => `• ${g.title} (${g.status})`).join('\n'))
      } else if (pause !== null) {
        const n = Number(pause[1])
        proactive.pause(n * (pause[2] === 'h' ? 3_600_000 : 60_000))
        await reply(thread, `Paused for ${String(n)} ${pause[2] === 'h' ? 'h' : 'min'}.`)
      }
    }
  }

  const status = async (thread: string): Promise<void> => {
    const lines: string[] = []
    const open = bridge.tasks.list().filter((t) => t.state === 'open' && t.thread !== thread)
    if (open.length === 0) lines.push('No open tasks.')
    for (const t of open) {
      lines.push(`• ${t.text.slice(0, TITLE_MAX)}`)
      for (const id of t.sessions) {
        const s = driver.stateOf(asSessionId(id))
        const since = s.since === null ? '' : `, ${howLong(Date.now() - s.since)}`
        lines.push(`    ${s.title}: ${SESSION_STATUS_TEXT[s.status]}${since}`)
      }
    }
    for (const r of residents.names()) lines.push(`${r.name}: ${r.state}`)
    lines.push(`${String(cardsWaiting(bridge))} waiting for you.`)
    try { await bridge.post(thread, lines.join('\n')) } finally { await bridge.finish(thread) }
  }

  return bridge.handle(10, async (m) => {
    const text = m.text.trim()
    if (m.kind === 'task' && STATUS.test(text)) { await status(m.thread); return true }
    const run = m.kind === 'task' ? proactiveCommand(text) : null
    if (run !== null) { await run(m.thread); return true }
    if (m.kind !== 'reply' || text.toLowerCase().replace(/[^a-z]/g, '') !== 'stop') return false
    const task = bridge.tasks.get(m.thread)
    if (task === null) return false
    for (const id of task.sessions) driver.interrupt(asSessionId(id))
    for (const id of task.residents) ignoreErrors(() => { residents.stop(id) }, 'a resident that is gone has nothing to stop')
    await bridge.post(m.thread, 'Stopped. The task stays open; reply here to carry on.')
    return true
  })
}
