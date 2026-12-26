/** The settings search's entries for the pages about agents, made from what each descriptor says its page shows. */
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { ASSISTANT_PROVIDER } from '@shared/domain/provider'
import { PROVIDERS, type ProviderField } from '@shared/providers'
import { agentSection } from '../../state/agentSection'
import { modeHelp, OVERRIDE_ROWS } from './controls/agentControls'
import type { SettingEntry } from './settingEntry'

type Words = Pick<SettingEntry, 'id' | 'label' | 'description' | 'testIds' | 'control'> & Pick<Partial<SettingEntry>, 'keywords' | 'keys'>

/** What the search knows of one row. A meter's entries are its plugin's (`pluginEntries`). */
function agentRowEntries(id: ProviderId, field: ProviderField): Words[] {
  const { label, command } = PROVIDERS[id].text
  switch (field.kind) {
    case 'program': return [{
      id: `${id}-program`, label: 'Program path', description: field.help,
      keywords: ['binary', 'executable', 'cli', 'command not found', 'check'], testIds: [`provider-path-${id}`, `provider-check-${id}`], keys: ['providers'], control: null,
    }]
    case 'model': return [{
      id: `${id}-model`, label: 'Default model', description: `The model new chats with ${label} start with.`,
      testIds: [`provider-model-${id}`], keys: ['providers'], control: { agent: id, field: 'model' },
    }]
    case 'mode': return [{
      id: `${id}-mode`, label: 'Default permission mode', description: modeHelp(field.own),
      keywords: ['permission', 'ask', 'plan', 'auto', 'manual', 'edit automatically'], testIds: [`provider-mode-${id}`], keys: ['providerOptions'],
      control: { agent: id, field: 'mode' },
    }]
    case 'override': return [{
      id: `${id}-${field.key}`, label: OVERRIDE_ROWS[field.key].label, description: OVERRIDE_ROWS[field.key].help,
      testIds: [`provider-${field.key}-${id}`], keys: ['providerOptions'], control: { agent: id, field: field.key },
    }]
    case 'startMenus': return [{
      id: `${id}-start-menus`, label: 'Show in start menus', description: `Whether ${label} is offered where a new session is started. Hidden, its sessions stay listed and can be resumed.`,
      keywords: ['hide', 'menu', 'new session'], testIds: [`provider-startMenus-${id}`], keys: ['providerOptions'], control: { agent: id, field: 'startMenus' },
    }]
    case 'accounts': return [
      {
        id: 'default-account', label: 'Default account',
        description: `New sessions start in the default account. Run a session as another ${label} account without signing out of this one.`,
        keywords: ['login', 'sign in', 'switch'], testIds: ['account-default-select'], control: { own: 'defaultAccount' },
      },
      {
        id: 'add-account', label: 'Add account',
        description: `Name another ${label} account and sign in to it. Each account keeps its own config folder.`,
        keywords: ['new', 'login', 'sign in', 'config', 'remove'], testIds: ['account-add*', 'account-name', 'account-*'], control: null,
      },
      {
        id: 'account-sign-in-token', label: 'Sign-in token',
        description: `Paste a token from ${command} setup-token so an account stays signed in for a year without a browser login.`,
        keywords: ['token', 'setup-token', 'oauth', 'expired', 'logged out', 'login'], testIds: ['account-token-*'], control: null,
      },
    ]
    case 'meter': return []
    case 'helpersRead': return [{
      id: `${id}-helpers-read`, label: `${PROVIDERS[ASSISTANT_PROVIDER].text.label}’s helpers may read its sessions`,
      description: `Whether Regent, the other residents and background summaries may read your ${label} sessions. Changed in Privacy.`,
      keywords: ['privacy', 'consent', 'residents'], testIds: [`agent-privacy-${id}`], control: null,
    }]
  }
}

/** The words that find anything on an agent's page, besides its name, which is the page's title. */
export const agentWords = (id: ProviderId): string[] => ['agent', 'provider', ...PROVIDERS[id].searchWords]

export const AGENT_ENTRIES: readonly SettingEntry[] = PROVIDER_IDS.flatMap((id): SettingEntry[] => {
  const { text: { label, about }, status, fields } = PROVIDERS[id]
  const here = { section: agentSection(id) }
  return [
    {
      ...here, agent: { id, field: null }, id: `use-${id}`, label: `Use ${label}`, description: about,
      keywords: [...agentWords(id), ...(status === 'preview' ? ['preview'] : [])], testIds: [`provider-switch-${id}`], keys: ['providers'],
      control: { agent: id, field: 'use' },
    },
    ...fields.flatMap((field) => agentRowEntries(id, field).map((w): SettingEntry => ({
      ...w, ...here, agent: { id, field }, keywords: [...agentWords(id), ...(w.keywords ?? [])],
    }))),
  ]
})

/** Settings → Agents → All agents. */
export const ALL_AGENTS_ENTRIES: readonly SettingEntry[] = [
  {
    id: 'providers', section: 'providers', label: 'New sessions use',
    description: 'The agent a new session starts with. Each agent has a page of its own, where it is switched on.',
    keywords: ['default', ...PROVIDER_IDS.flatMap((id) => [PROVIDERS[id].text.label, ...agentWords(id)])], testIds: ['provider-default', 'agent-open-*'], keys: ['defaultProvider'],
    severalAgents: true, control: { own: 'defaultProvider' },
  },
  {
    id: 'transcript-chat', section: 'providers', label: 'Run sessions as a chat, like the VS Code extension',
    description: 'Messages sent from a session Chat tab run it as a chat: replies stream in as they are written, tools ask for permission right there. A session runs either as a chat or in its terminal.',
    keywords: ['conversation', 'permission', 'stream'], testIds: ['setting-transcript-chat'], keys: ['transcriptChat'],
    control: { switch: 'transcriptChat' },
  },
  {
    id: 'new-sessions-in-chat', section: 'providers', label: 'Open new sessions in the chat',
    description: 'A session started with + opens on its Chat tab instead of its terminal. Needs Run sessions as a chat.',
    testIds: ['setting-new-sessions-in-chat'], keys: ['newSessionsInChat'],
    control: { switch: 'newSessionsInChat' },
  },
  {
    id: 'hide-tool-call-io', section: 'providers', label: 'Hide tool calls in the chat',
    description: 'Leaves out the boxes showing what the agent ran and what came back (commands, file reads, edits), so the Chat tab is what you said and what it said.',
    keywords: ['tools', 'output', 'collapse'], testIds: ['setting-hide-tool-call-io'],
    control: { switch: 'hideToolCallIo' },
  },
  {
    id: 'auto-continue', section: 'providers', label: 'Auto continue after a usage limit',
    description: 'When a chat stops at a usage limit, Apiary sends “continue” 2 minutes after the limit resets, even after a restart.',
    keywords: ['limit', 'rate limit', 'resume', 'continue', '5-hour', 'weekly'], testIds: ['setting-auto-continue'], keys: ['autoContinue'],
    control: { own: 'autoContinue' },
  },
]
