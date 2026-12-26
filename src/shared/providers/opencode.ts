import { CHOSEN_BUSY } from '../domain/busyAnimation'
import { OPENCODE_SCREEN } from '../opencodeScreen'
import type { ProviderDescriptor } from './types'

/** From its documentation and source alone: no OpenCode has been run. */
export const opencode: ProviderDescriptor = {
  id: 'opencode',
  status: 'preview',
  text: {
    label: 'OpenCode', product: 'OpenCode', command: 'opencode', update: 'update', recipient: 'the provider of the model you choose, or OpenCode',
    about: 'What you type to it goes to the provider of the model you choose. While no provider is signed in, it goes to the free models OpenCode hosts. '
      + 'What you answered with “always” in OpenCode still holds here. Apiary cannot see rules set by an organisation, a macOS profile or a plugin: '
      + 'what they deny may be asked instead, or allowed.',
    historyFolder: null,
  },
  badge: { letters: 'OC', outline: 'shield' },
  searchWords: ['opencode', 'open code'],
  alwaysOn: false,
  // The only version its shapes were read from.
  minimumVersion: '2.6.7',
  knownModels: [],
  // `provider/model`: the model's part can have `/`, `:` and `@` too, and can begin with `~`.
  modelId: { pattern: /^\w[\w.:/@~+-]{0,199}$/, strict: false },
  helpersRead: 'helpersReadOpenCode',
  capabilities: {
    terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
    chat: {
      // No Auto: OpenCode's own reviews nothing, and approves what is not denied. The model in use says its efforts.
      fork: true, sendNow: false, permissionModes: ['manual', 'acceptEdits', 'plan'], efforts: [], models: true,
      mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
    },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { customConfigDir: false, signInToken: false, usageMeter: true, limitReset: false },
    policy: 'none',
    residents: false,
  },
  screen: OPENCODE_SCREEN,
  busy: CHOSEN_BUSY,
  fields: [
    { kind: 'program', help: 'Leave it empty to use the opencode on your PATH.' },
    { kind: 'model' }, { kind: 'mode', own: 'Manual, which asks first' }, { kind: 'override', key: 'openAs' }, { kind: 'override', key: 'newInChat' }, { kind: 'startMenus' },
    { kind: 'meter', pluginId: 'opencode-usage', consent: null }, { kind: 'helpersRead' },
  ],
}
