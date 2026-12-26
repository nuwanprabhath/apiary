import { explainActivity } from '../activity'
import { CHOSEN_BUSY } from '../domain/busyAnimation'
import { CHAT_MODELS, CLAUDE_EFFORTS, MODEL_ID } from '../domain/chat'
import { readTerminalNotice } from '../terminalNotice'
import { readTerminalPrompt } from '../terminalPrompt'
import type { ProviderDescriptor } from './types'

export const claude: ProviderDescriptor = {
  id: 'claude',
  status: 'released',
  text: {
    label: 'Claude', product: 'Claude Code', command: 'claude', update: 'update', recipient: 'Anthropic',
    about: 'What you type to it goes to Anthropic. Always on: Apiary’s own helpers run on it.',
    historyFolder: '~/.claude/projects',
  },
  badge: { letters: 'CC', outline: 'square' },
  searchWords: ['claude'],
  alwaysOn: true,
  minimumVersion: null,
  knownModels: CHAT_MODELS,
  modelId: { pattern: MODEL_ID, strict: true },
  helpersRead: 'free',
  capabilities: {
    terminal: {
      fork: true, playbooks: true, suspendGuard: true, renameCommand: true, readsTypedInput: true,
      modelCommand: ['default', 'opus', 'sonnet', 'haiku'],
    },
    chat: {
      fork: true, sendNow: true, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: CLAUDE_EFFORTS, models: true,
      mcpCard: true, aside: true, login: true, playbooks: true, reload: true,
    },
    sessions: { import: true, move: true, schedule: 'always', changeSurface: true },
    accounts: { customConfigDir: true, signInToken: true, usageMeter: true, limitReset: true },
    policy: 'enforced',
    residents: true,
  },
  screen: { explain: explainActivity, question: readTerminalPrompt, notice: readTerminalNotice },
  busy: CHOSEN_BUSY,
  fields: [
    { kind: 'program', help: 'Leave it empty to use the claude on your PATH. Apiary’s own helpers run this program too.' },
    { kind: 'model' }, { kind: 'mode', own: 'Claude Code’s settings, else Auto' },
    { kind: 'override', key: 'openAs' }, { kind: 'override', key: 'newInChat' }, { kind: 'override', key: 'autoContinue' },
    { kind: 'startMenus' }, { kind: 'accounts' }, { kind: 'meter', pluginId: 'claude-usage', consent: 'claudeUsage' },
  ],
}
