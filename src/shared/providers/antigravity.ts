import { explainAntigravityActivity } from '../antigravityScreen'
import type { ProviderDescriptor } from './types'

export const antigravity: ProviderDescriptor = {
  id: 'antigravity',
  status: 'released',
  text: {
    label: 'Antigravity', product: 'Antigravity', command: 'agy', update: 'update', recipient: 'Google',
    about: 'What you type to it goes to Google. Apiary asks it for your usage every few minutes. '
      + 'New terminals start in the mode set in agy, which may run commands without asking. Chats here ask first, unless another mode is chosen.',
    historyFolder: null,
  },
  badge: { letters: 'AG', outline: 'circle' },
  searchWords: ['antigravity', 'agy', 'google', 'gemini'],
  alwaysOn: false,
  // The first version safe with one `agy` per chat: before 1.5.28 two at once could mix up their
  // conversations, and before 1.6.1 they could sign the person out on macOS.
  minimumVersion: '1.6.1',
  knownModels: [],
  modelId: { pattern: /^\w[\w.\-[\]]{0,199}$/, strict: false },
  helpersRead: 'helpersReadAntigravity',
  capabilities: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      fork: false, sendNow: false, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      // As `agy acp` names them.
      efforts: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'xhigh', label: 'Extra' }],
      models: true,
      mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: false },
    policy: 'none',
    residents: false,
  },
  // Its questions and notices are not read: a choice is answered in the terminal itself.
  screen: { explain: explainAntigravityActivity, question: () => null, notice: () => null },
  busy: { glyph: 'braille', workingWords: ['Generating'], doneWords: ['Worked'] },
  fields: [
    { kind: 'program', help: 'Leave it empty to use the agy on your PATH.' },
    { kind: 'model' }, { kind: 'mode', own: 'Manual, which asks first' }, { kind: 'override', key: 'openAs' }, { kind: 'override', key: 'newInChat' },
    { kind: 'startMenus' }, { kind: 'meter', pluginId: 'antigravity-usage', consent: null }, { kind: 'helpersRead' },
  ],
}
