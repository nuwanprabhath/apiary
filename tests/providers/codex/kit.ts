import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityStatus } from '@shared/activity'
import type { ProviderKit } from '../../conformance/kit'
import { must } from '../../fixtures/must'
import { keepsInStage, losesInStage } from '../installFake'
import { installCodex } from './install'

const SCREENS = readFileSync(join(import.meta.dirname, '../../fixtures/codex/screens.txt'), 'utf8').split(/^=== /m)

/** One of the hand-written screens, with the line ends a terminal needs. */
function written(name: string, reads: ActivityStatus) {
  const screen = must(SCREENS.find((part) => part.startsWith(`${name}\n`)), name)
  return { name, reads, printed: screen.split('\n').slice(1).join('\r\n') }
}

export const codexKit: ProviderKit = {
  id: 'codex',
  name: 'Codex',
  ownChoices: true,
  declares: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      fork: false, sendNow: false, permissionModes: ['manual', 'acceptEdits', 'auto'],
      efforts: [
        { id: 'none', label: 'None' }, { id: 'minimal', label: 'Minimal' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra high' }, { id: 'max', label: 'Max' }, { id: 'ultra', label: 'Ultra' },
        { id: 'persistent', label: 'Persistent' },
      ],
      models: true, mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: true },
    policy: 'none',
    residents: false,
  },
  nullParts: {
    accounts: 'one sign-in, its own', oneShot: 'every way it runs a prompt lets it use its tools', handover: 'every way it runs a prompt lets it use its tools',
  },
  alwaysOn: false,
  versions: { current: '0.180.0', tooOld: '0.179.0' },
  install: installCodex,
  settings: (before, binary) => ({ ...before, providers: { ...before.providers, codex: { ...before.providers.codex, enabled: true, binary } } }),
  store: (fake, _home, kept) => { keepsInStage(fake, kept) },
  lose: losesInStage,
  helpersRead: 'helpersReadCodex',
  notItsModel: 'opus',
  strangers: {
    CLAUDE_CODE_OAUTH_TOKEN: 'not-a-token', CLAUDE_CONFIG_DIR: '/not/a/folder', CLAUDECODE: '1',
    ANTHROPIC_API_KEY: 'not-a-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    // Of a session of Codex's own that Apiary was started from.
    CODEX_THREAD_ID: 'another-thread', CODEX_SANDBOX: 'seatbelt', CODEX_SANDBOX_NETWORK_DISABLED: '1',
  },
  screens: [
    written('idle', 'idle'), written('working', 'running'), written('thinking', 'running'), written('permission', 'waiting'), written('edit', 'waiting'),
    written('question', 'waiting'), written('trust', 'waiting'),
  ],
  usage: {
    windows: [
      { group: null, label: '5-hour limit', usedPercent: 25, resetsAtMs: 4_102_444_800_000 }, { group: null, label: 'Weekly limit', usedPercent: 40, resetsAtMs: 4_102_444_800_000 },
    ],
    read: async (world) => (await world.c.service.providers.get('codex').usage?.())?.windows ?? [],
  },
  accounts: null,
  refusalEndsTurn: false,
  settingsGoWithAMessage: true,
  signIn: 'program',
}
