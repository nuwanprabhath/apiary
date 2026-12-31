import { WRONG_PART } from '@shared/answerPart'
import { apiaryToolName, REGENT_KIND, type ResidentRefused } from '@shared/domain/residents'
import { DAY_MS } from '@shared/time'
import { isTurnGuardRefusal } from '@shared/turnGuard'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { isPlainExit, refusalReason, refusalWording } from '../residents/toolRefusals'
import type { DeskParts } from './deskPiece'

const WATCH_EVERY_MS = 15 * 60_000
/** On duty with work this long and no finished turn means Regent is stuck or cannot start. Hours with nothing to do never count: Regent takes a turn only when something comes in. */
export const SILENT_AFTER_MS = 6 * 3_600_000
/** A day's cap on the watch's own posts, so a Regent failing in many ways cannot flood the channel. */
export const WATCH_POSTS_PER_DAY = 6
const FROM = 'Apiary here, about Regent:'
/** An inline code span the Markdown conversion leaves as it is, so the words in it cannot become a link or a ping. */
const code = (text: string): string => `\`${text.replace(/`/g, "'")}\``

/**
 * While the person is on holiday, Apiary watches Regent for them, since Regent is their only link and
 * cannot report its own failures: a kind of refused or failed tool call it did not put right in the
 * same turn (not a command's own exit code, nor the turn guard at work), a setup problem (node
 * missing, signed out), or work for hours on duty with no finished turn each become one line in the
 * owner's Slack channel. Each problem is said once per Apiary run, at most `WATCH_POSTS_PER_DAY` a day.
 */
export function regentWatchWith(clock: { now: () => number; everyMs: number }) {
  return (parts: DeskParts): (() => void) => {
    const { bridge, residents, proactive } = parts
    const regent = () => residents.names().find((n) => n.kindId === REGENT_KIND)
    const said = new Set<string>()
    const posts: number[] = []
    let lastTurnAt = clock.now()

    const say = (key: string, text: string): void => {
      if (proactive?.onHoliday() !== true || said.has(key)) return
      const now = clock.now()
      while (posts.length > 0 && now - (posts[0] ?? now) >= DAY_MS) posts.shift()
      if (posts.length >= WATCH_POSTS_PER_DAY) { log.info('residents', 'the Regent watch held a post: daily cap reached'); return }
      said.add(key)
      posts.push(now)
      fireAndForget(bridge.post(null, `${FROM} ${text}`, { answers: false }).catch((e: unknown) => {
        said.delete(key)
        posts.splice(posts.indexOf(now), 1)
        throw e
      }), 'slack')
    }

    const offRefused = residents.onRefusal((e: ResidentRefused) => {
      if (e.residentId !== regent()?.id || isPlainExit(e.tool, e.text) || isTurnGuardRefusal(e.text)) return
      // Another path read later does not make up for a path refused; a part asked for wrongly is put right by asking again.
      if (e.recovered && (apiaryToolName(e.tool) !== 'gitlab_read' || e.text.includes(WRONG_PART))) return
      const reason = refusalReason(e.text)
      say(`refused\n${e.tool}\n${reason}`, `a call to ${code(apiaryToolName(e.tool))} came back refused or failed, ${e.recovered ? 'and only other reads worked' : 'and it did not get it to work'} in that turn: ${code(refusalWording(e.text))}.`)
    })

    const offTurn = residents.onTurnEnded((e) => { if (e.residentId === regent()?.id) lastTurnAt = clock.now() })

    const check = (): void => {
      const r = regent()
      if (r === undefined) return
      if (r.setupNeeded !== null) say(`setup\n${r.setupNeeded}`, `it cannot work: ${code(r.setupNeeded)}.`)
      if (!r.onDuty || !r.busy) { lastTurnAt = clock.now(); return }
      const silentFor = clock.now() - lastTurnAt
      if (r.setupNeeded === null && silentFor >= SILENT_AFTER_MS) {
        say(`silent\n${String(lastTurnAt)}`, `it has had work for ${String(Math.floor(silentFor / 3_600_000))} hours without finishing a turn. It may be stuck or unable to start.`)
      }
    }
    const timer = setInterval(check, clock.everyMs)
    timer.unref()

    return () => { clearInterval(timer); offRefused(); offTurn() }
  }
}

export const regentWatch = regentWatchWith({ now: () => Date.now(), everyMs: WATCH_EVERY_MS })
