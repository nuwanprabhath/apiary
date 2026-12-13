import { asSessionId } from '@shared/domain/ids'
import { ignoreErrors } from '@shared/ignoreErrors'
import { plainForSlack } from '../proactive/slackFormat'
import { cardsWaiting } from './approvals'
import type { DeskParts, DeskPiece } from './deskPiece'

const STATUS = /^[/!]?status$/i
const PAUSE = /^pause\s+(\d{1,6})\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)?$/
const PAUSE_MIN_MINUTES = 1
const PAUSE_MAX_MINUTES = 24 * 60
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
  /** A proactive command's answer: final Slack text, so stored words such as a goal's title are never read as Markdown. */
  const reply = async (thread: string, text: string): Promise<void> => {
    try { await bridge.post(thread, text, { plain: true }) } finally { await bridge.finish(thread) }
  }

  /** The proactive commands; null when the text is none of them. */
  const proactiveCommand = (text: string): ((thread: string) => Promise<void>) | null => {
    const t = text.trim().toLowerCase()
    const pause = PAUSE.exec(t)
    const known = t === 'off today' || t === 'back' || t === 'brief' || t === 'goals' || pause !== null
    if (!known) return null
    return async (thread) => {
      if (proactive === null || !proactive.enabled()) { await reply(thread, 'Proactive mode is off.'); return }
      if (t === 'off today') { proactive.setOffToday(true); await reply(thread, 'Off today: I will hold everything but urgent.') }
      else if (t === 'back') { proactive.setOffToday(false); await reply(thread, 'Back: I will offer again.') }
      else if (t === 'brief') {
        try { await proactive.brief() } finally { await bridge.finish(thread) }
      } else if (t === 'goals') {
        const names = proactive.nameUsers()
        const goals = proactive.goals()
        await reply(thread, goals.length === 0 ? 'No goals yet.' : goals.map((g) => `• ${plainForSlack(g.title, names)} (${g.status})`).join('\n'))
      } else if (pause !== null) {
        const hours = (pause[2] ?? '').startsWith('h')
        const minutes = Number(pause[1]) * (hours ? 60 : 1)
        if (minutes < PAUSE_MIN_MINUTES || minutes > PAUSE_MAX_MINUTES) { await reply(thread, 'I can pause from 1 minute to 24 hours, for example `pause 2h`.'); return }
        proactive.pause(minutes * 60_000)
        await reply(thread, `Paused for ${hours ? `${String(Number(pause[1]))} h` : `${String(minutes)} min`}.`)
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
