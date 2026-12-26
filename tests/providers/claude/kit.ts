import { mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { ActivityStatus } from '@shared/activity'
import type { ProviderKit, StoredConversation } from '../../conformance/kit'
import { must } from '../../fixtures/must'
import { installFake, marksLost } from '../installFake'

const RESETS = '2026-12-30T08:00:00Z'

/** A conversation as claude keeps one, in the folder's project. */
function keep(home: string, { id, cwd, title, updatedAtMs, turns }: StoredConversation): void {
  const folder = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  const line = (type: string, more: object): object => ({ type, sessionId: id, cwd, isSidechain: false, timestamp: new Date(updatedAtMs).toISOString(), ...more })
  const lines = [
    ...turns.flatMap(({ you, agent }, i) => [
      line('user', { uuid: `you-${String(i)}`, message: { role: 'user', content: you } }),
      line('assistant', { uuid: `agent-${String(i)}`, message: { role: 'assistant', model: 'claude-heron-1', content: [{ type: 'text', text: agent }] } }),
    ]),
    ...(title === null ? [] : [{ type: 'custom-title', customTitle: title, sessionId: id }]),
  ]
  const file = join(folder, `${id}.jsonl`)
  writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''))
  utimesSync(file, updatedAtMs / 1000, updatedAtMs / 1000)
}

const recorded = (name: string, reads: ActivityStatus) => ({ name, reads, printed: readFileSync(join(import.meta.dirname, `../../fixtures/activity/${name}.txt`), 'utf8') })

export const claudeKit: ProviderKit = {
  id: 'claude',
  name: 'Claude',
  declares: {
    terminal: {
      fork: true, playbooks: true, suspendGuard: true, renameCommand: true, readsTypedInput: true, modelCommand: ['default', 'opus', 'sonnet', 'haiku'],
    },
    chat: {
      fork: true, sendNow: true, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra high' }, { id: 'max', label: 'Max' }],
      models: true, mcpCard: true, aside: true, login: true, playbooks: true, reload: true,
    },
    sessions: { import: true, move: true, schedule: 'always', changeSurface: true },
    accounts: { customConfigDir: true, signInToken: true, usageMeter: true, limitReset: true },
    policy: 'enforced',
    residents: true,
  },
  nullParts: {
    journal: 'its own files are read', conversations: 'its own files are the list', usage: 'its meter is a status-bar plugin',
  },
  alwaysOn: true,
  versions: { current: '2.1.358', tooOld: null },
  install: (dir) => installFake(dir, 'claude', join(import.meta.dirname, 'fake.mjs')),
  settings: (before, binary) => ({ ...before, providers: { ...before.providers, claude: { ...before.providers.claude, binary } } }),
  store: (_fake, home, kept) => { for (const c of kept) keep(home, c) },
  lose: (fake, id, file) => {
    unlinkSync(file)
    marksLost(fake, id)
  },
  helpersRead: 'free',
  notItsModel: 'no such model',
  // Another session's: with these its program takes itself for a part of that one.
  strangers: { CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 'another', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_MESSAGING_TOKEN: 'not-a-token' },
  screens: [
    ...['startup-idle', 'idle-after-answer', 'idle-after-question-prose'].map((name) => recorded(name, 'idle')),
    recorded('working', 'running'),
    ...['permission-prompt', 'question-prompt', 'trust-prompt'].map((name) => recorded(name, 'waiting')),
  ],
  usage: {
    windows: [
      { group: null, label: '5-hour', usedPercent: 40, resetsAtMs: Date.parse(RESETS) },
      { group: null, label: '7-day', usedPercent: 12, resetsAtMs: Date.parse(RESETS) },
    ],
    read: async ({ c }) => {
      const limits = () => c.service.usage['latest'].get(c.accounts.defaultId())
      await c.privacy.gate.grant('claudeUsage')
      // As the app does once its first window has loaded: the meter asks nothing of a Claude not found yet.
      await c.service.providers.probe('claude')
      c.plugins.startStatusBar()
      try {
        await expect.poll(limits).toBeDefined()
        const { fiveHour, sevenDay } = must(limits(), 'its limits')
        return [['5-hour', fiveHour], ['7-day', sevenDay]].flatMap(([label, w]) => (typeof label !== 'string' || typeof w !== 'object' ? [] : [{ group: null, label, usedPercent: w.utilization, resetsAtMs: Date.parse(w.resetsAt ?? '') }]))
      } finally { c.plugins.stopStatusBar() }
    },
  },
  accounts: {
    add: ({ c }) => Promise.resolve(c.accounts.add('Second')),
    of: ({ env }, { c }) => c.accounts.list().accounts.find((a) => (a.isMain ? undefined : c.accounts.configRootFor(a.id)) === env.CLAUDE_CONFIG_DIR)?.id ?? null,
  },
  refusalEndsTurn: false,
  signIn: 'account',
}
