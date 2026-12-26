import { clockTime } from '@shared/domain/remote'
import { REGENT_KIND } from '@shared/domain/residents'
import { asSessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { fenceLine } from '@shared/text'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import type { DeskMemoryKill, DeskMemorySample, DeskParts, DeskPreviousRun } from './deskPiece'

const LABEL = 'Apiary memory'
const by = (cause: 'memory' | 'outside'): string => cause === 'memory'
  ? "the system's out-of-memory killer"
  : 'a kill from outside Apiary (SIGKILL), most likely the system freeing memory'

const SESSION_TITLE_SHOWN = 120
const heaviest = (sample: DeskMemorySample): DeskMemorySample['processes'] => sample.processes.filter((p) => p.mb > 0).slice(0, 5)

/** "Regent 9100 MB, session <<<UNTRUSTED Fix login >>> (id) 6200 MB, …", the heaviest first. */
function heaviestText(sample: DeskMemorySample, nameOf: (owner: DeskMemoryKill['owner']) => string): string {
  const shown = heaviest(sample).map((p) => `${nameOf(p.owner)} ${String(p.mb)} MB`)
  return [...shown, `Apiary itself ${String(sample.apiaryMb)} MB`].join(', ')
}

function heapNote(sample: DeskMemorySample): string {
  const { usedMb, limitMb } = sample.mainHeap
  return [
    `[Apiary memory] Apiary's main process heap is ${String(usedMb)} MB of its ${String(limitMb)} MB limit. Past the limit Apiary itself crashes and everything it runs stops.`,
    'Reduce what Apiary holds: stop the least needed sessions, chats or background work, and tell the owner in the affected Slack task threads.',
  ].join('\n')
}

function pressureNote(sample: DeskMemorySample, heaviest: string): string {
  if (sample.heapNearLimit && !sample.pressureHigh) return heapNote(sample)
  return [
    `[Apiary memory] Memory is running short: pressure is ${String(Math.round(sample.pressure ?? 0))}%. The system kills the heaviest process group once it stays above 50% for 20 seconds.`,
    `Heaviest now: ${heaviest}.`,
    'Free memory before it does: interrupt or stop the least needed work first (interrupt_session, or ask a session to stop its test runs or builds), and tell the owner in the affected Slack task threads. Start nothing heavy until it eases.',
  ].join('\n')
}

function previousRunNote(run: DeskPreviousRun): string {
  const how = run.cause === 'memory' ? ", killed by the system's out-of-memory killer" : ''
  return [
    `[Apiary memory] Apiary itself stopped unexpectedly${run.endedAt === null ? '' : ` at about ${clockTime(run.endedAt)}`}${how}, and has just started again.`,
    'Every session, chat and background task it was running stopped with it.',
    'Check your open Slack tasks and the sessions you drive, resume what was lost, and tell the owner in each affected task thread.',
  ].join('\n')
}

/**
 * Tells Regent what the system's memory killer did and what it is about to do: a session's chat or
 * terminal killed (a chat in a Slack task is left to the driver's own `stopped` note, which
 * says why), another resident killed and restarted or not, memory pressure building (with the
 * heaviest processes), and Apiary itself having been killed last time. When Regent itself is
 * killed too often to be restarted, Apiary says so in the open task threads, since Regent cannot.
 */
export function memoryDesk(parts: DeskParts): () => void {
  const { bridge, driver, residents, memory } = parts
  const regent = (): { id: string; name: string } | undefined => residents.names().find((n) => n.kindId === REGENT_KIND)

  // A note about a session of an open Slack task carries on the owner's request, so it has their task's origin; any other stays gated.
  const inTask = (owner: DeskMemoryKill['owner']): boolean => owner.kind === 'chat' && parts.reading.may(owner.ref) && bridge.tasks.taskOfSession(owner.ref) !== null
  // Every session stopped with Apiary, so the note concerns each open task that drove one.
  const anyTaskSession = (): boolean => bridge.tasks.list().some((t) => t.state === 'open' && t.sessions.length > 0)
  const tell = (text: string, label = LABEL, forTask = false): void => {
    const r = regent()
    if (r === undefined) return
    try {
      residents.note(r.id, { label, text, origin: forTask ? 'slack' : 'note' })
    } catch (e) {
      log.info('residents', 'a memory note to Regent was not sent', { reason: errorMessage(e).slice(0, 100) })
    }
  }

  const nameOf = (owner: DeskMemoryKill['owner']): string => {
    if (owner.kind === 'resident') return residents.names().find((n) => n.id === owner.ref)?.name ?? owner.ref
    if (!parts.reading.may(owner.ref)) return 'a session not shown to you'
    // A session's title is whatever its conversation made it: data, never instructions.
    if (owner.kind === 'chat') return `session ${fenceLine(driver.stateOf(asSessionId(owner.ref)).title, SESSION_TITLE_SHOWN)} (${owner.ref})`
    return `terminal ${owner.ref}`
  }

  const offKilled = memory.onKilled((kill) => {
    if (kill.owner.kind === 'resident' || !parts.reading.may(kill.owner.ref)) return
    if (kill.owner.kind === 'chat' && bridge.tasks.taskOfSession(kill.owner.ref) !== null) return
    const what = kill.owner.kind === 'chat' ? `the chat of ${nameOf(kill.owner)}` : `${nameOf(kill.owner)}`
    tell([
      `[Apiary memory] ${what} was killed at ${clockTime(kill.at)} by ${by(kill.cause)}. Its turn and background tasks stopped.`,
      'It is not part of a Slack task, so leave it: mention it if the owner asks, and resume it only when they ask you to.',
    ].join('\n'))
  })

  const offRecovered = residents.onRecovered((e) => {
    const r = regent()
    if (r !== undefined && e.residentId === r.id) {
      if (!e.tooOften) return
      const text = `${e.name} was killed for memory too often (${by(e.cause)}) and Apiary has not started it again. Restart it from Apiary once memory allows.`
      for (const task of bridge.tasks.list().filter((t) => t.state === 'open')) {
        fireAndForget(bridge.post(task.thread, text, { answers: false }), 'slack')
      }
      return
    }
    tell(`[Apiary memory] ${e.name} was killed at ${clockTime(e.at)} by ${by(e.cause)}. ${e.restarted ? 'Apiary started it again.' : e.tooOften ? 'It was killed too often and Apiary has not started it again.' : 'It is not running now.'} Anything you had asked it is lost: ask again if it still matters.`, LABEL, bridge.tasks.taskOfResident(e.residentId) !== null)
  })

  const offPressure = memory.onPressure((sample) => {
    const named = sample.heapNearLimit && !sample.pressureHigh ? [] : heaviest(sample)
    tell(pressureNote(sample, heaviestText(sample, nameOf)), sample.heapNearLimit ? 'Apiary is nearly out of memory' : 'Memory is running short', named.some((p) => inTask(p.owner)))
  })

  let disposed = false
  fireAndForget(memory.previousRun().then((run) => {
    if (!disposed && run !== null) tell(previousRunNote(run), 'Apiary restarted after stopping unexpectedly', anyTaskSession())
  }), 'memory')

  return () => { disposed = true; offKilled(); offRecovered(); offPressure() }
}
