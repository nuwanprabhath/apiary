import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityStatus } from '@shared/activity'
import type { ProviderKit } from '../../conformance/kit'
import { must } from '../../fixtures/must'
import { keepsInStage, losesInStage } from '../installFake'
import { installOpenCode } from './install'

const SCREENS = readFileSync(join(import.meta.dirname, '../../fixtures/opencode/screens.txt'), 'utf8').split(/^=== /m)

/** One of the hand-written screens, with the line ends a terminal needs. */
function written(name: string, reads: ActivityStatus) {
  const screen = must(SCREENS.find((part) => part.startsWith(`${name}\n`)), name)
  return { name, reads, printed: screen.split('\n').slice(1).join('\r\n') }
}

export const openCodeKit: ProviderKit = {
  id: 'opencode',
  name: 'OpenCode',
  declares: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      // Each model names its own efforts.
      fork: true, sendNow: false, permissionModes: ['manual', 'acceptEdits', 'plan'], efforts: [], models: true,
      mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: false },
    policy: 'none',
    residents: false,
  },
  nullParts: { accounts: 'its sign-ins are its own', oneShot: 'every run leaves a conversation', handover: 'nobody wrote one' },
  alwaysOn: false,
  versions: { current: '2.6.7', tooOld: '2.6.6' },
  install: installOpenCode,
  settings: (before, binary) => ({ ...before, providers: { ...before.providers, opencode: { ...before.providers.opencode, enabled: true, binary } } }),
  store: (fake, _home, kept) => { keepsInStage(fake, kept) },
  storedId: 'ses_6c1f0a2b3d4eAb12Cd34Ef56Gh',
  lose: losesInStage,
  helpersRead: 'helpersReadOpenCode',
  notItsModel: 'opus',
  modelEfforts: ['low', 'high', 'thinking'],
  // Not `ANTHROPIC_API_KEY`: a key in the environment is how many sign in to it.
  strangers: {
    CLAUDE_CODE_OAUTH_TOKEN: 'not-a-token', CLAUDE_CONFIG_DIR: '/not/a/folder', CLAUDECODE: '1',
    // Of an OpenCode that Apiary was started from.
    OPENCODE_SESSION_ID: 'ses_another', OPENCODE_CLIENT: 'cli', OPENCODE_PASSWORD: 'not-a-password',
  },
  screens: [written('idle', 'idle'), written('working', 'running'), written('permission', 'waiting'), written('question', 'waiting')],
  usage: {
    windows: ['Rolling limit', 'Weekly limit', 'Monthly limit'].map((label, i) => ({ group: 'OpenCode Go', label, usedPercent: [12, 30, 8][i] ?? 0, resetsAtMs: 1767225600000 })),
    read: async (world) => (await world.c.service.providers.get('opencode').usage?.())?.windows ?? [],
  },
  accounts: null,
  refusalEndsTurn: true,
  ownChoices: true,
  signIn: 'optional',
}
