import { isRecord } from '@shared/guards'
import { isTicketList, type TicketAction, type TicketList } from '@shared/domain/residentTickets'
import type { ResidentTickets } from './kindTypes'

export interface TicketResident {
  config: { name: string }
  kind: { tickets?: ResidentTickets }
  /** Settles when the kind's `prepare` last finished. */
  ready: Promise<void>
}

/**
 * Runs a command in the resident's space with its env (`ResidentService.runIn`): `argv` is expanded
 * (`{bin:…}`, `{option:…}`), `data` is appended after it as it is. Resolves with stdout.
 */
export type RunIn = (argv: string[], data?: readonly string[]) => Promise<string>

const STDERR_LINE_MAX = 300

/**
 * A failed run in words the tab can show: the last line the program wrote to stderr, or that it
 * did not answer in time. Never the error's message, which can hold the command line (the script's
 * path, a note's text).
 */
function failure(name: string, e: unknown): Error {
  const cause = e instanceof Error && isRecord(e.cause) ? e.cause : {}
  if (cause.killed === true || typeof cause.signal === 'string') return new Error(`${name} did not answer in time`)
  const stderr = typeof cause.stderr === 'string' ? cause.stderr : ''
  const last = stderr.split('\n').map((l) => l.trim()).filter((l) => l !== '').at(-1)
  return new Error(last === undefined ? `${name} failed` : `${name} failed: ${last.slice(0, STDERR_LINE_MAX)}`)
}

function requireTickets(r: TicketResident): ResidentTickets {
  const tickets = r.kind.tickets
  if (tickets === undefined) throw new Error(`${r.config.name} keeps no ticket list`)
  return tickets
}

/** The kind's ticket list, or null when its program has none yet (no sections). */
export async function readTickets(r: TicketResident, runIn: RunIn): Promise<TicketList | null> {
  const tickets = requireTickets(r)
  await r.ready
  let out: string
  try {
    out = await runIn([...tickets.listArgv])
  } catch (e) {
    throw failure(r.config.name, e)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(out)
  } catch {
    parsed = null
  }
  if (!isTicketList(parsed)) throw new Error(`${r.config.name} answered a ticket list Apiary cannot read`)
  return parsed.sections.length === 0 ? null : parsed
}

/** The service's ticket calls over its residents: `require` finds one by id (or throws), `runIn` runs in its space. */
export function ticketControl<R extends TicketResident>(require: (id: string) => R, runIn: (r: R, argv: string[], data?: readonly string[]) => Promise<string>): {
  list: (id: string) => Promise<TicketList | null>
  act: (id: string, action: TicketAction) => Promise<TicketList | null>
} {
  const bound = (id: string): [R, RunIn] => {
    const r = require(id)
    return [r, (argv, data) => runIn(r, argv, data)]
  }
  return {
    list: (id) => readTickets(...bound(id)),
    act: (id, action) => {
      const [r, run] = bound(id)
      return runTicketAction(r, action, run)
    },
  }
}

/** Changes one ticket (a note, the backlog), then answers the list as it is after. */
export async function runTicketAction(r: TicketResident, action: TicketAction, runIn: RunIn): Promise<TicketList | null> {
  const tickets = requireTickets(r)
  await r.ready
  const command = tickets.actionCommand(action)
  try {
    await runIn([...command.argv], command.data)
  } catch (e) {
    throw failure(r.config.name, e)
  }
  return readTickets(r, runIn)
}
