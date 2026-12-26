import { MR_DESK_KIND, REGENT_KIND, SCOUT_KIND } from '@shared/domain/residents'
import type { ResidentConfig, ResidentMessage, ResidentOptionField, ResidentStatus } from '@shared/domain/residents'
import { kindInfos, kindOf, newResident } from '../../src/main/residents/kinds'
import type { FakeApiary } from './fakeApiary'

/** Every day, all day: an enabled resident with nothing running is idle, never asleep. */
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00' }

/** Configures Regent in the fake's settings: on duty all day, enabled unless said otherwise. */
export function withRegent(fake: FakeApiary, opts: { enabled?: boolean; history?: ResidentMessage[] } = {}): void {
  const config = { ...newResident(kindOf(REGENT_KIND), new Set()), enabled: opts.enabled ?? true, schedule: ALWAYS }
  fake.state.settings = { ...fake.state.settings, residents: [config] }
  if (opts.history !== undefined) fake.state.residentHistory.set(config.id, opts.history)
}

/** Regent's status as main would push it, in `state` with `activity`. */
export function regentStatus(state: ResidentStatus['state'], activity: string | null = null): ResidentStatus {
  return {
    id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: state !== 'asleep', state, activity, phase: null, progress: null, onDuty: true,
    appearance: { glyph: 'bee', palette: 'gold', animation: 'halo' }, digest: null, digestPaused: null, usageGap: null, attention: null, pending: null, permissions: [], quickActions: [], setupNeeded: null, hasTickets: false,
    cycle: null, refusals: [],
  }
}

/** Configures Scout beside whatever is configured: on duty all day, enabled. */
export function withScout(fake: FakeApiary): void {
  const taken = new Set(fake.state.settings.residents.map((c) => c.id))
  const config = { ...newResident(kindOf(SCOUT_KIND), taken), enabled: true, schedule: ALWAYS }
  fake.state.settings = { ...fake.state.settings, residents: [...fake.state.settings.residents, config] }
}

/** Scout's status as main would push it: working, its phase follows the activity as main derives it. */
export function scoutStatus(state: ResidentStatus['state'], extra: Partial<ResidentStatus> = {}): ResidentStatus {
  const activity = extra.activity ?? null
  return {
    id: 'scout', kind: SCOUT_KIND, name: 'Scout', enabled: state !== 'asleep', state, activity,
    phase: state === 'working' && activity !== null ? kindOf(SCOUT_KIND).phaseOf?.(activity) ?? null : null, progress: null, onDuty: true,
    appearance: { glyph: 'compass', palette: 'ember', animation: 'seek' }, digest: null, digestPaused: null, usageGap: null, attention: null, pending: null, permissions: [], quickActions: [], setupNeeded: null, hasTickets: true,
    cycle: { everyMinutes: 60, nextAt: null, running: false, paused: null }, refusals: [],
    ...extra,
  }
}

/** Configures the MR desk beside whatever is configured: on duty all day, enabled. */
export function withMrDesk(fake: FakeApiary): void {
  const taken = new Set(fake.state.settings.residents.map((c) => c.id))
  const config = { ...newResident(kindOf(MR_DESK_KIND), taken), enabled: true, schedule: ALWAYS }
  fake.state.settings = { ...fake.state.settings, residents: [...fake.state.settings.residents, config] }
}

/** The MR desk's status as main would push it, with anything else it should carry. */
export function mrDeskStatus(state: ResidentStatus['state'], extra: Partial<ResidentStatus> = {}): ResidentStatus {
  return {
    id: 'mr-desk', kind: MR_DESK_KIND, name: 'MR desk', enabled: state !== 'asleep', state, activity: null, phase: null, progress: null, onDuty: true,
    appearance: { glyph: 'honeypot', palette: 'amber', animation: 'stir' }, digest: null, digestPaused: null, usageGap: null, attention: null, pending: null, permissions: [], quickActions: [], setupNeeded: null, hasTickets: false,
    cycle: { everyMinutes: 15, nextAt: null, running: false, paused: null }, refusals: [],
    ...extra,
  }
}

/** The MR desk's config with nothing set yet, on duty all day. */
export function deskConfig(options: Record<string, string> = {}): ResidentConfig {
  return { ...newResident(kindOf(MR_DESK_KIND), new Set()), enabled: true, schedule: ALWAYS, options }
}

/** Option fields like the MR desk's: a required GitLab project (text) and a local clone (folder). */
export const DESK_FIELDS: ResidentOptionField[] = [
  { key: 'project', label: 'GitLab project', help: 'The group/project path its MRs are read from.', input: 'text', required: true },
  { key: 'clone', label: 'Local clone', help: 'Where it checks out a branch to review.', input: 'folder', required: true },
]

/** Gives the MR desk kind `DESK_FIELDS` in the fake, whatever main's kind declares today. */
export function withDeskFields(fake: FakeApiary): void {
  fake.override('residentKinds', async () => kindInfos().map((k) => (k.id === 'mr-desk' ? { ...k, optionFields: DESK_FIELDS } : k)))
}

let n = 0
export function message(role: ResidentMessage['role'], text: string, streaming = false): ResidentMessage {
  n += 1
  return { id: `${role}-${String(n)}`, role, text, at: Date.now(), streaming }
}
