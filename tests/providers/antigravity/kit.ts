import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityStatus } from '@shared/activity'
import type { ProviderKit } from '../../conformance/kit'
import { must } from '../../fixtures/must'
import { installFake, keepsInStage, losesInStage } from '../installFake'

const RECORDING = readFileSync(join(import.meta.dirname, '../../fixtures/agy/terminal-idle-working-permission.txt'), 'utf8').split(/^=== /m)

/** One screen of the recording, with the line ends a terminal needs. */
function recorded(name: string, reads: ActivityStatus) {
  const screen = must(RECORDING.find((part) => part.startsWith(`work/${name} `)), name)
  return { name, reads, printed: screen.split('\n').slice(1).join('\r\n') }
}

export const antigravityKit: ProviderKit = {
  id: 'antigravity',
  name: 'Antigravity',
  declares: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      fork: false, sendNow: false, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra' }],
      models: true, mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: false },
    policy: 'none',
    residents: false,
  },
  nullParts: { accounts: 'one sign-in, its own', oneShot: 'every run leaves a conversation', handover: 'nobody wrote one' },
  alwaysOn: false,
  versions: { current: '1.6.3', tooOld: '1.6.0' },
  install: (dir) => installFake(dir, 'agy', join(import.meta.dirname, 'fake.mjs')),
  settings: (before, binary) => ({ ...before, providers: { ...before.providers, antigravity: { ...before.providers.antigravity, enabled: true, binary } } }),
  store: (fake, _home, kept) => { keepsInStage(fake, kept) },
  lose: losesInStage,
  helpersRead: 'helpersReadAntigravity',
  notItsModel: 'opus',
  strangers: {
    CLAUDE_CODE_OAUTH_TOKEN: 'not-a-token', CLAUDE_CONFIG_DIR: '/not/a/folder', CLAUDECODE: '1',
    ANTHROPIC_API_KEY: 'not-a-key', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
  },
  screens: [recorded('idle', 'idle'), recorded('typed', 'idle'), recorded('working-1', 'running'), recorded('tool-running', 'running'), recorded('permission', 'waiting')],
  usage: {
    windows: [{ group: 'Gemini Models', label: 'Weekly Limit', usedPercent: 0, resetsAtMs: Date.parse('2026-12-30T08:58:39Z') }],
    read: async (world) => (await world.c.service.providers.get('antigravity').usage?.())?.windows ?? [],
  },
  accounts: null,
  refusalEndsTurn: false,
  signIn: 'program',
}
