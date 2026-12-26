import { CHOSEN_BUSY } from '../domain/busyAnimation'
import { CODEX_SCREEN } from '../codexScreen'
import type { ChatEffort } from '../domain/chat'
import type { ProviderDescriptor } from './types'

/** Its documented efforts, lowest first; a model lists those it takes, and may have others. */
export const CODEX_EFFORTS: readonly ChatEffort[] = [
  { id: 'none', label: 'None' }, { id: 'minimal', label: 'Minimal' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra high' }, { id: 'max', label: 'Max' }, { id: 'ultra', label: 'Ultra' },
  { id: 'persistent', label: 'Persistent' },
]

/** Everything here is from its documentation and source: no Codex has been run. */
export const codex: ProviderDescriptor = {
  id: 'codex',
  status: 'preview',
  text: {
    label: 'Codex', product: 'Codex', command: 'codex', update: null, recipient: 'OpenAI',
    about: 'What you type to it goes to OpenAI, which is also told that Apiary started it. Apiary asks it for your usage every few minutes. '
      + 'Chats and terminals here start in Manual, which asks before it changes a file. They have only the tools set up in Codex itself.',
    historyFolder: null,
  },
  badge: { letters: 'CX', outline: 'hexagon' },
  searchWords: ['codex', 'openai', 'chatgpt', 'gpt'],
  alwaysOn: false,
  // The only version the shapes were read from. A newer one is taken, and what it adds is told apart when it is met.
  minimumVersion: '0.180.0',
  knownModels: [],
  // A model of another vendor or of this computer has `/` and `:` in its id.
  modelId: { pattern: /^\w[\w.:/@+-]{0,199}$/, strict: false },
  helpersRead: 'helpersReadCodex',
  capabilities: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      // Plan is missing: Codex has it only behind an interface it calls experimental.
      fork: false, sendNow: false, permissionModes: ['manual', 'acceptEdits', 'auto'], efforts: CODEX_EFFORTS, models: true,
      mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: true },
    policy: 'none',
    residents: false,
  },
  screen: CODEX_SCREEN,
  busy: CHOSEN_BUSY,
  fields: [
    { kind: 'program', help: 'Leave it empty to use the codex on your PATH.' },
    { kind: 'model' }, { kind: 'mode', own: 'Manual, which asks first' }, { kind: 'override', key: 'openAs' }, { kind: 'override', key: 'newInChat' }, { kind: 'override', key: 'autoContinue' },
    { kind: 'startMenus' }, { kind: 'meter', pluginId: 'codex-usage', consent: null }, { kind: 'helpersRead' },
  ],
}
