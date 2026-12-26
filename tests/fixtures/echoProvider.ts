/**
 * A fourth agent, for tests only: importing this file adds its id and descriptor to the two lists the app is built
 * from, in this test file's process alone. Nothing in `src/` knows it, so no build can offer it. Import it before
 * anything from `src/` that reads the lists as it loads (the settings' defaults, the providers' store).
 */
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { CAN_NOTHING } from '@shared/domain/provider'
import { OUTPUT_ONLY, type ScreenProfile } from '@shared/screenProfiles'
import { CHOSEN_BUSY } from '@shared/domain/busyAnimation'
import { PROVIDERS, type ProviderDescriptor } from '@shared/providers'

const id: string = 'echo'
/** Outside the closed type, which only the compiler minds. */
export const ECHO = id as ProviderId

/** Its screens say in words what it does. */
const explain: ScreenProfile['explain'] = (screen, _lastOutputAtMs, _now, alive) => {
  if (!alive) return { status: 'stopped', rule: 'gone', line: null }
  if (screen.includes('echo is at work')) return { status: 'running', rule: 'spinner', line: null }
  if (screen.includes('echo asks')) return { status: 'waiting', rule: 'prompt', line: null }
  return { status: 'idle', rule: 'quiet', line: null }
}

const echo: ProviderDescriptor = {
  id: ECHO,
  status: 'preview',
  text: { label: 'Echo', product: 'Echo', command: 'echo-agent', update: null, recipient: 'nobody', about: 'What you type to it stays here.', historyFolder: null },
  badge: { letters: 'EC', outline: 'hexagon' },
  searchWords: ['echo'],
  alwaysOn: false,
  minimumVersion: null,
  knownModels: [],
  modelId: { pattern: /^\w[\w.:/@+-]{0,199}$/, strict: false },
  helpersRead: null,
  capabilities: { ...CAN_NOTHING, sessions: { ...CAN_NOTHING.sessions, import: true } },
  screen: { ...OUTPUT_ONLY, explain },
  busy: CHOSEN_BUSY,
  fields: [
    { kind: 'program', help: 'Leave it empty to use the echo-agent on your PATH.' },
    { kind: 'model' }, { kind: 'override', key: 'openAs' }, { kind: 'override', key: 'newInChat' }, { kind: 'startMenus' },
    { kind: 'helpersRead' },
  ],
}

const ids: readonly ProviderId[] = PROVIDER_IDS
if (!ids.includes(ECHO)) {
  (ids as ProviderId[]).push(ECHO)
  PROVIDERS[ECHO] = echo
}
