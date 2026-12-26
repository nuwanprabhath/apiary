import type { JSX } from 'react'
import type { NewSessionInfo } from '@shared/types'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { agentSection } from '../../state/agentSection'
import { AgentPage } from './sections/AgentPage'
import { AllAgentsSection } from './sections/AllAgentsSection'
import { ACCOUNTS_AGENT } from './agentPages'
import type { SettingsView } from './controls/ownControls'
import { SessionsSection } from './sections/SessionsSection'
import { SearchSection } from './sections/SearchSection'
import { SidebarSection } from './sections/SidebarSection'
import { ThemesSectionEntry } from './sections/ThemesSectionEntry'
import { TerminalSection } from './sections/TerminalSection'
import { PluginsSection } from './sections/PluginsSection'
import { PetsSection } from './sections/PetsSection'
import { ResidentsSection } from './sections/ResidentsSection'
import { ProactiveSection } from './sections/ProactiveSection'
import { PlaybooksSection } from './sections/PlaybooksSection'
import { SlackSection } from './sections/SlackSection'
import { UpdatesSection } from './sections/UpdatesSection'
import { GeneralSection } from './sections/GeneralSection'
import { PrivacySection } from './sections/PrivacySection'
import { DiagnosticsSection } from './sections/DiagnosticsSection'

/**
 * Everything any section could need. A section takes only the slice it uses — see each one's own
 * props — and `registry.ts` wires the full bag down to it, rather than every section's signature
 * having to agree on one shape.
 */
interface SectionProps extends SettingsView {
  indexed: number | null
  notesIndexed: number
  /** A login session an account started: the window opens it as a tab. */
  onLoginStarted: (info: NewSessionInfo) => void
  onOpenSection: (id: string) => void
  /** The playbook whose editor Playbooks opens on arrival, or null. */
  openPlaybook: string | null
}

/** The navigation's headings, in order. A section names its group, and `SECTIONS` its place in it. */
export const SECTION_GROUPS = [
  { id: 'work', label: 'Work' },
  { id: 'agents', label: 'Agents' },
  { id: 'look', label: 'Look' },
  { id: 'helpers', label: 'Helpers' },
  { id: 'app', label: 'This app' },
] as const

type SectionGroupId = typeof SECTION_GROUPS[number]['id']

export interface Section {
  id: string
  label: string
  group: SectionGroupId
  /** Shown under the section heading, saying what this group of settings is for. */
  blurb: string
  Component: (props: SectionProps) => JSX.Element
  /** How this screen looks (themes, pets): never on the work machine's view of a remote window. */
  screen?: true
  /**
   * Only on the work machine's view of a remote window: the residents there (their statuses, chats
   * and badge) are the work machine's, so this machine's are managed from one of its own windows.
   */
  machineOnly?: true
  /** This agent's own page: only where the agent can be switched on (`useAgentPages`). */
  agent?: ProviderId
}

export const SECTIONS: Section[] = [
  {
    id: 'sessions',
    group: 'work',
    label: 'Sessions',
    blurb: 'How sessions get into Apiary, and how often it looks for new ones.',
    Component: ({ draft, patch }) => <SessionsSection draft={draft} patch={patch} />,
  },
  {
    id: 'playbooks',
    group: 'work',
    // Main's playbook calls are `remote`: a remote window edits the work machine's, whose sessions follow them.
    machineOnly: true,
    label: 'Playbooks',
    blurb: 'Ways you want certain work done, word for word, that sessions follow when the moment comes.',
    Component: ({ openPlaybook }) => <PlaybooksSection openPlaybook={openPlaybook} />,
  },
  {
    id: 'search',
    group: 'work',
    label: 'Search',
    blurb: 'What the search box looks at when you type in it.',
    Component: ({ draft, patch, indexed, notesIndexed, rebuilding, onRebuild }) => (
      <SearchSection
        draft={draft} patch={patch} indexed={indexed} notesIndexed={notesIndexed}
        rebuilding={rebuilding} onRebuild={onRebuild}
      />
    ),
  },
  {
    id: 'terminal',
    group: 'work',
    label: 'Terminal',
    blurb: 'The shells Apiary starts for a session.',
    Component: ({ draft, patch }) => <TerminalSection draft={draft} patch={patch} />,
  },
  {
    id: 'plugins',
    group: 'work',
    label: 'Plugins',
    blurb: 'Extras that add a button to the bar under a session.',
    Component: ({ draft, patch, plugins, machineHost }) => <PluginsSection draft={draft} patch={patch} plugins={plugins} machineHost={machineHost} />,
  },
  {
    id: 'providers',
    group: 'agents',
    label: 'All agents',
    blurb: 'How sessions run, whichever agent they are with, and how each agent is.',
    Component: ({ draft, patch, machineHost, onOpenSection }) => (
      <AllAgentsSection draft={draft} patch={patch} machineHost={machineHost} onOpenSection={onOpenSection} />
    ),
  },
  ...PROVIDER_IDS.map((id): Section => ({
    id: agentSection(id),
    group: 'agents',
    agent: id,
    label: PROVIDERS[id].text.label,
    blurb: `How Apiary runs ${PROVIDERS[id].text.label}. A choice made here holds for its sessions only.`,
    Component: ({ onLoginStarted, onOpenSection, ...view }) => <AgentPage id={id} view={view} onLoginStarted={onLoginStarted} onOpenSection={onOpenSection} />,
  })),
  {
    id: 'themes',
    group: 'look',
    screen: true,
    label: 'Themes',
    blurb: 'How Apiary looks: colours, type, shape and effects.',
    Component: () => <ThemesSectionEntry />,
  },
  {
    id: 'sidebar',
    group: 'look',
    label: 'Sidebar',
    blurb: 'How the session list behaves while you work.',
    Component: ({ draft, patch }) => <SidebarSection draft={draft} patch={patch} />,
  },
  {
    id: 'pets',
    group: 'look',
    screen: true,
    label: 'Pets',
    blurb: 'Little characters that keep you company along the edge of the window.',
    Component: () => <PetsSection />,
  },
  {
    id: 'residents',
    group: 'helpers',
    machineOnly: true,
    label: 'Residents',
    blurb: 'Always-on helpers that live in Apiary, each with its own name, hours and model.',
    Component: ({ onOpenSection }) => (
      <>
        <ResidentsSection onOpenSection={onOpenSection} />
        <ProactiveSection />
      </>
    ),
  },
  {
    id: 'slack',
    group: 'helpers',
    // Main's four Slack channels are `remote`: a remote window shows and edits the work machine's.
    machineOnly: true,
    label: 'Slack',
    blurb: 'Talk to Regent from a Slack channel. Each machine has its own channel.',
    Component: ({ onOpenSection }) => <SlackSection onOpenSection={onOpenSection} />,
  },
  {
    id: 'general',
    group: 'app',
    label: 'General',
    blurb: 'Its windows, this computer, and remote access.',
    Component: ({ draft, patch, machineHost }) => <GeneralSection draft={draft} patch={patch} machineHost={machineHost} />,
  },
  {
    id: 'privacy',
    group: 'app',
    label: 'Privacy',
    blurb: 'What Apiary sends off this machine, what it keeps, and how to delete it.',
    Component: ({ draft, machineHost, onOpenSection }) => <PrivacySection draft={draft} machineHost={machineHost} onOpenSection={onOpenSection} />,
  },
  {
    id: 'updates',
    group: 'app',
    label: 'Updates',
    blurb: 'How Apiary keeps itself up to date.',
    Component: ({ draft, patch, update }) => <UpdatesSection draft={draft} patch={patch} update={update} />,
  },
  {
    id: 'diagnostics',
    group: 'app',
    label: 'Diagnostics',
    blurb: 'A log you can switch on when something goes wrong, and send on.',
    Component: ({ draft, patch }) => <DiagnosticsSection draft={draft} patch={patch} />,
  },
]

/** Ids of sections that are gone, so a link to one still leads to its settings. */
const MOVED: Readonly<Record<string, string>> = ACCOUNTS_AGENT === null ? {} : { accounts: agentSection(ACCOUNTS_AGENT) }

/** The section a link's id means, among those on this view; the first one for an id nobody knows. */
export const sectionOf = (sections: readonly Section[], id: string): Section | undefined =>
  sections.find((s) => s.id === (MOVED[id] ?? id)) ?? sections[0]

/** `sections` under their groups' headings; a group with none on this view is left out. */
export const sectionGroups = (sections: readonly Section[]): Array<{ id: SectionGroupId; label: string; sections: Section[] }> =>
  SECTION_GROUPS.map((g) => ({ ...g, sections: sections.filter((s) => s.group === g.id) })).filter((g) => g.sections.length > 0)
