/**
 * The world both implementations of `window.apiary` are put in before `bridgeContract.ts` runs
 * (TEST-5): the one window they model, and the plugins they are configured with. Pure data, so the
 * real loopback (`tests/integration/contract.test.ts`) builds its main-process plugins around it
 * and the fake (`tests/component/contract.test.tsx`) builds its payloads from it. Neither can then
 * describe a different plugin than the other, and a clause can speak in these ids.
 */
import type { PluginBarItem, PluginSettingField } from '@shared/domain/plugins'
import type { StatusBarItem, StatusBarPanel } from '@shared/domain/statusBar'
import type { HistorySuggestion } from '@shared/domain/proactive'

/**
 * What the folder browser sees at home in both implementations (the loopback's temp home, the
 * fake's modelled one): these folders, sorted, plus hidden ones (`.claude`, `work-a/.cache`) it
 * must not list. `work-a` holds `src`. A repository has a `.git`; `origin.git` is a bare one and has none.
 */
export const BROWSE_HOME = {
  folders: ['origin.git', 'picked', 'repo-c', 'repo-c-wt', 'work-a', 'work-b'],
  repos: ['repo-c', 'repo-c-wt'],
  nested: { parent: 'work-a', child: 'src' },
} as const

/**
 * The window the contract runs in. Number 1, filling a known rectangle, so a clause can drop a tab
 * inside it ("onto this window") or far outside every window ("onto the desktop"). A tab torn off
 * lands in window `DETACHED_WINDOW_NUMBER`, which both implementations treat as already open.
 */
export const THIS_WINDOW = { number: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 } } as const
export const DETACHED_WINDOW_NUMBER = 2
/** What a picture of the one window comes back as (`appWindowPreview`): the loopback's page, shrunk. */
export const WINDOW_PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQ0jEAAAEKAIcZ+6drAAAAAElFTkSuQmCC'
export const INSIDE_THIS_WINDOW = { x: 40, y: 40 } as const
export const OUTSIDE_EVERY_WINDOW = { x: 5000, y: 5000 } as const

/** A session-bar plugin: puts one `badge` button on every session's bar. */
export const BAR_PLUGIN = {
  id: 'contract-badge',
  name: 'Contract badge',
  description: 'Puts a badge on every session bar.',
  fields: [{ kind: 'number', key: 'level', label: 'Level', default: 3, min: 1, max: 9 }] satisfies PluginSettingField[],
} as const

export const BAR_ITEM: Omit<PluginBarItem, 'pluginId'> = {
  id: 'badge', icon: 'link', label: 'badge', title: 'Contract badge', action: { kind: 'none' }, tone: 'normal',
}

/** A status-bar plugin: one item with a dashboard behind it. */
export const STATUS_PLUGIN = {
  id: 'contract-meter',
  name: 'Contract meter',
  description: 'A meter in the status bar.',
  fields: [] satisfies PluginSettingField[],
} as const

export const STATUS_ITEM: Omit<StatusBarItem, 'pluginId'> = {
  id: 'meter', icon: 'gauge', text: 'meter 42', title: 'Contract meter', tone: 'normal', action: { kind: 'panel' }, detail: [],
}

export const STATUS_PANEL: StatusBarPanel = {
  title: 'Contract meter',
  refreshable: true,
  sections: [{ kind: 'note', text: 'All quiet.' }],
}

/** A second status-bar plugin, whose one item opens a section of Settings. */
export const HELD_PLUGIN = {
  id: 'contract-held',
  name: 'Contract held',
  description: 'Waits to be allowed in Settings.',
  fields: [] satisfies PluginSettingField[],
} as const

export const HELD_ITEM: Omit<StatusBarItem, 'pluginId'> = {
  id: 'held',
  text: 'allow in Settings',
  title: 'Contract held',
  tone: 'normal',
  action: { kind: 'settings', section: 'privacy' },
  detail: [],
}

/** The version the fake `agy` says it is, and the one the fake finds installed. */
export const AGY_VERSION = '1.6.3'

/** The release the update feed offers in both implementations. */
export const FEED_VERSION = '9.9.9'

/**
 * Remote access's home side in both implementations. The loopback seeds `remote-hosts.json` with
 * `recent` (most recent first) and answers a host probe from `probes` (a host not named there is
 * "No machine called … was found"); the fake lists the same hosts and answers the same probes. A
 * connect to `up` works, one to `pairing` reaches the work machine's Apiary, which refuses naming the
 * pairing code it was sent, and any other host cannot be reached over ssh at all.
 */
export const REMOTE_WORLD = {
  recent: ['work-box', 'lab-box'],
  probes: { 'work-box': 'ready', 'lab-box': 'stopped', 'up-box': 'ready', 'pair-box': 'ready' },
  up: 'up-box',
  pairing: 'pair-box',
  gone: 'gone-box',
} as const

/** What main says when ssh cannot resolve the host (`describeSshFailure` on the loopback's canned stderr). */
export const noMachineMessage = (host: string): string => `No machine called ${host} was found.`

/** What the loopback's stub work machine refuses with: the pairing code `remoteConnect` handed it. */
export const pairingSeenMessage = (code: string | undefined): string => `The work machine was sent the pairing code ${code ?? 'none'}.`

const NO_EVIDENCE = { offerIds: [], actionIds: [] }

/**
 * What a history scan finds in both implementations (the loopback's `history`, the fake's
 * `historyScan`): a rule with an enforced scope, a rule scoped only to a schedule (which main refuses
 * to keep, `hasEnforcedScope`) and a routine.
 */
export const HISTORY_WORLD: HistorySuggestion[] = [
  { id: 'h-rule', kind: 'rule', text: 'Retry timeouts on g/p', sessions: [], rule: { group: 'ciWrite', mode: 'act', scope: { project: 'g/p', failureKind: 'timeout' }, evidence: NO_EVIDENCE } },
  { id: 'h-loose', kind: 'rule', text: 'Retry schedule 7', sessions: [], rule: { group: 'ciWrite', mode: 'act', scope: { scheduleId: 7 }, evidence: NO_EVIDENCE } },
  { id: 'h-routine', kind: 'routine', text: 'Friday sweep', sessions: [], routine: { id: 'friday-sweep', name: 'Friday sweep', enabled: true, days: [5], time: '16:00', instructions: 'Sweep.', allowsInvestigate: false } },
]
