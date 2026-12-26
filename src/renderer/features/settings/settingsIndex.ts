import { SETTINGS } from '@shared/settings/schema'
import type { SettingEntry } from './settingEntry'
import { DESIGNER } from './agentPages'
import { AGENT_ENTRIES, ALL_AGENTS_ENTRIES } from './agentEntries'
import { APP_ENTRIES } from './appEntries'
import { GENERAL_ENTRIES } from './generalEntries'

export type { SettingEntry } from './settingEntry'

export const SEARCH_ENTRIES: readonly SettingEntry[] = [
  {
    id: 'auto-import-all', section: 'sessions', label: 'Automatically import all sessions',
    description: 'Every session Apiary discovers is imported without being picked by hand, on startup and whenever it rescans. The import dialog stays available.',
    keywords: ['discover', 'add'], testIds: ['setting-auto-import-all'], keys: ['autoImportAll'],
    control: { switch: 'autoImportAll' },
  },
  {
    id: 'auto-import-interval', section: 'sessions', label: 'Check for new sessions periodically',
    description: 'A session you start in a terminal outside the app shows up on its own, rather than only when you press Refresh. Every N minutes.',
    keywords: ['rescan', 'interval', 'minutes', 'refresh'],
    testIds: ['setting-auto-import-interval-enabled', 'setting-auto-import-interval', 'setting-interval-preset-*'],
    keys: ['autoImportIntervalMinutes'],
    control: { switch: 'autoImportInterval', number: 'autoImportIntervalMinutes' },
  },
  {
    id: 'playbooks', section: 'playbooks', label: 'Playbooks',
    description: 'Instructions you would otherwise paste into a session, kept word for word with when they apply. Sessions in a playbook\'s GitLab projects follow it, or ask you first. Fill-ins are asked each time.',
    keywords: ['prompt', 'instructions', 'template', 'fill-in', 'merge request', 'mr', 'review', 'gitlab', 'project'],
    testIds: ['playbook-*', 'playbooks-*'],
    control: null,
  },
  {
    id: 'search-chat-content', section: 'search', label: 'Search inside conversations',
    description: 'Matches what was actually said in a session: ticket and merge-request numbers, branch names, pipeline ids, any phrase you remember, not just the session title. Off falls back to titles alone.',
    keywords: ['index', 'full text', 'content'], testIds: ['setting-search-chat-content'], keys: ['searchChatContent'],
    control: { switch: 'searchChatContent' },
  },
  {
    id: 'search-session-notes', section: 'search', label: 'Search session notes',
    description: 'Notes you write on a session are matched by the search box too. Turning this off empties the note index; the notes are kept.',
    testIds: ['setting-search-session-notes'], keys: ['searchSessionNotes'],
    control: { switch: 'searchSessionNotes' },
  },
  {
    id: 'search-rebuild', section: 'search', label: 'Rebuild index',
    description: 'Apiary keeps the search index up to date on its own. Rebuild it if results ever look stale. Shows how many sessions and notes are indexed.',
    keywords: ['reindex', 'stale', 'refresh'], testIds: ['search-rebuild', 'search-index-status'],
    control: { own: 'rebuildIndex' },
  },
  {
    id: 'reveal-active', section: 'sidebar', label: 'Reveal the open session in the sidebar',
    description: 'Switching to a tab scrolls the sidebar to that session and highlights it. Turn this off to leave the sidebar where you left it.',
    keywords: ['scroll', 'follow', 'tab'], testIds: ['setting-reveal-active'], keys: ['revealActiveInSidebar'],
    control: { switch: 'revealActiveInSidebar' },
  },
  {
    id: 'recent', section: 'sidebar', label: 'Show a Recent section',
    description: 'Lists sessions worked in recently, below Pinned, so a session you just left is one click away. Within the last N hours.',
    keywords: ['hours', 'pinned'], testIds: ['setting-recent-enabled', 'setting-recent-hours'],
    keys: ['recentSectionEnabled', 'recentSectionHours'],
    control: { switch: 'recentSectionEnabled', number: 'recentSectionHours' },
  },
  {
    id: 'hide-old', section: 'sidebar', label: 'Hide sessions not used for a while',
    description: 'Sessions you have not worked in for longer than this drop out of the sidebar. Search still finds them, and pinned or open sessions always show. Not used in N days.',
    keywords: ['old', 'stale', 'days', 'archive'], testIds: ['setting-hide-old-enabled', 'setting-hide-old-days'],
    keys: ['hideOldSessionsEnabled', 'hideOldSessionsDays'],
    control: { switch: 'hideOldSessionsEnabled', number: 'hideOldSessionsDays' },
  },
  {
    id: 'theme-describe', section: 'themes', label: 'Describe a theme',
    description: `In your own words, like the Matrix movie or a calm forest at dusk. ${DESIGNER} designs it and you see it straight away; nothing changes until you keep it. Or pick one of the themes, rename or delete your own.`,
    keywords: ['generate', 'colours', 'colors', 'dark', 'light', 'appearance', 'look', 'safe theme', 'reset'],
    testIds: ['theme-describe', 'theme-generate', 'theme-card*', 'theme-delete', 'theme-name*', 'theme-refine*', 'theme-preview*', 'theme-reset', 'theme-save-as'],
    control: null,
  },
  {
    id: 'theme-model', section: 'themes', label: 'Designed by',
    description: `The ${DESIGNER} model that designs themes.`, keywords: ['model', 'opus', 'sonnet', 'haiku'],
    testIds: ['theme-model'],
    control: { own: 'themeModel' },
  },
  {
    id: 'theme-daylight', section: 'themes', label: 'Light',
    description: 'The light behind a theme that has one: the time it is now, or dawn, day, dusk or night held still.',
    keywords: ['daylight', 'time of day', 'dawn', 'dusk', 'night', 'glass'], testIds: ['theme-daylight'],
    control: { own: 'daylight' },
  },
  {
    id: 'theme-animated', section: 'themes', label: 'Animated effects',
    description: 'Off shows each effect as a still picture. Effects never move while Animations is reduced.',
    keywords: ['motion', 'still'], testIds: ['theme-animated'],
    control: { own: 'themeAnimated' },
  },
  {
    id: 'motion', section: 'themes', label: 'Animations',
    description: 'Automatic turns continuous animations off when your system asks for less motion, or when Apiary is drawing without the graphics card. Automatic, full or reduced.',
    keywords: ['motion', 'reduced', 'full', 'automatic', 'gpu', 'accessibility'], testIds: ['setting-motion'], keys: ['motion'],
    control: { own: 'motion' },
  },
  {
    id: 'theme-intensity', section: 'themes', label: 'Effect intensity',
    description: 'Tones every effect down without changing the theme.', keywords: ['slider', 'strength'],
    testIds: ['theme-intensity'],
    control: { own: 'themeIntensity' },
  },
  {
    id: 'busy-animation', section: 'themes', label: 'Working animation',
    description: 'Shown beside the line that says an agent is working. Choose the animation and its colour.',
    keywords: ['spinner', 'busy', 'colour', 'color', 'spark'], testIds: ['busy-animation-*', 'busy-color-*'],
    keys: ['busyAnimation', 'busyAnimationColor'],
    control: null,
  },
  {
    id: 'terminal-minimal-prompt', section: 'terminal', label: 'Minimal prompt: just $',
    description: 'The shell prompt shows nothing but $, no user, host or path, so the whole line is yours to type in. Works in bash and zsh, after your own startup files.',
    keywords: ['shell', 'ps1', 'bash', 'zsh'], testIds: ['setting-terminal-minimal-prompt'], keys: ['terminalMinimalPrompt'],
    control: { switch: 'terminalMinimalPrompt' },
  },
  {
    id: 'terminal-shorten-path', section: 'terminal', label: 'Shorten the path in the prompt',
    description: 'A worktree path takes most of a narrow terminal first line. Apiary asks the shell to keep only the last few folders. Keep the last N folders. Uses bash PROMPT_DIRTRIM.',
    keywords: ['folders', 'worktree', 'dirtrim', 'directory'],
    testIds: ['setting-terminal-shorten-path', 'setting-terminal-path-segments', 'terminal-shorten-note'],
    keys: ['terminalShortenPath', 'terminalPathSegments'],
    control: { switch: 'terminalShortenPath', number: 'terminalPathSegments' },
  },
  {
    id: 'pets-enabled', section: 'pets', label: 'Show pets',
    description: 'Little characters that live on the status bar and up the sidebar rail when it is collapsed. They wander, nap, read, and cheer your agents on. Drag one to move it, click it to chat.',
    keywords: ['companion', 'character', 'mascot'], testIds: ['setting-pets-enabled'],
    control: { own: 'petsEnabled' },
  },
  {
    id: 'pets-hatch', section: 'pets', label: 'Hatch a new pet',
    description: `Describe how it looks and what it is like, or let ${DESIGNER} surprise you. Pick the model for the new pet.`,
    keywords: ['create', 'new', 'generate', 'model'], testIds: ['pet-describe', 'pet-hatch*', 'pet-model*', 'pet-surprise*'],
    control: null,
  },
  {
    id: 'residents', section: 'residents', label: 'Resident agents',
    description: 'Always-on helpers that live in Apiary. Each has its own name, hours and model. Add one, set when it works, enable or remove it.',
    keywords: ['agent', 'helper', 'hours', 'model', 'name', 'enabled', 'assistant', 'badge'],
    testIds: ['resident-*'], keys: ['residents'],
    control: null,
  },
  {
    id: 'proactive', section: 'residents', label: 'Proactive Regent',
    description: 'Regent notices what needs you (a question, a failed pipeline, a due routine) and offers the next step. Hours, away detection, how much it may do on its own, learned rules, routines and status commands.',
    keywords: ['offers', 'status command', 'script', 'autonomy', 'away', 'quiet hours', 'routine', 'shadow', 'goals'],
    testIds: ['proactive-*'], keys: ['proactive'],
    control: null,
  },
  {
    id: 'slack', section: 'slack', label: 'Slack',
    description: 'Talk to Regent from a Slack channel. Bot token, channel and member id for this machine, and a connection test.',
    keywords: ['token', 'channel', 'bot', 'member', 'instructions', 'connection'], testIds: ['slack-*'],
    control: null,
  },
  {
    id: 'read-other-accounts', section: 'residents', label: 'Let residents read sessions from your other Claude accounts',
    description: 'Off: a resident sees only sessions of the account it runs under. On: residents can search and read sessions you ran under any account.',
    keywords: ['account', 'privacy'], testIds: ['resident-read-other-accounts'], keys: ['readOtherAccounts'],
    control: { own: 'readOtherAccounts' },
  },
  ...ALL_AGENTS_ENTRIES,
  ...AGENT_ENTRIES,
  ...GENERAL_ENTRIES,
  ...APP_ENTRIES,
]

/** True where `testId` is one of the entry's ids (or under one of its prefixes). */
export const entryOwns = (entry: SettingEntry, testId: string): boolean =>
  entry.testIds.some((id) => (id.endsWith('*') ? testId.startsWith(id.slice(0, -1)) : id === testId))

/** An entry only for what this dialog shows: a screen-only setting is not on the work machine's view. */
export const isThisMachineOnly = (entry: SettingEntry): boolean =>
  entry.keys !== undefined && entry.keys.length > 0 && entry.keys.every((k) => SETTINGS[k].scope === 'screen')
