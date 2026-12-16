import { SCOUT_KIND } from '@shared/domain/residents'
import type { ResidentConfig } from '@shared/domain/residents'
import { RESIDENT_FIELD_DEFAULTS } from '@shared/settings/residents'
import { parseGitlabProject } from '@shared/mentions/gitlabProject'
import { errorMessage } from '@shared/errors'
import type { ResidentKind, ResidentTickets } from '../kindTypes'
import { CLAUDE_SETTINGS_FILE, pathFirstSettings } from '../claudeSettings'
import type { KindDeps } from './kindDeps'
import { blockedLines, pythonWrapper, subcommandsFromHelp, subcommandsIn } from './cliTools'
import { mraConfigured as cloneAndProjectSet, optionOf } from './mrDeskConfig'
import { ToolProbe } from './mrDeskTools'
import { SCOUT_BLOCKED, TKA_AGENTS, TKA_JUDGE_BUDGET, TKA_WEEKLY_PAUSE, highlightsPending, tkaConfigFor, tkaProgress, tkaUsageFile } from './scoutConfig'

const SCOUT_CYCLE_PROMPT = 'Run one Scout cycle.'
const ERASE_ACTION_ID = 'erase-data'
const SCOUT_CYCLE_DOING = 'Scouting your tickets'
const SCOUT_CYCLE_MINUTES = 60
/** How often the badge re-reads the waiting comments between answers; a local read, no GitLab call. */
const HIGHLIGHTS_CHECK_MINUTES = 5

/** Apiary's part of the prompt: who it is here and the tools Apiary gives it. The rest is tka's `RESIDENT.md`. */
const scoutPreamble = (name: string, everyMinutes: number): string => [
  `You are ${name}, the user's ticket scout, living inside Apiary.`,
  `Apiary runs your cycle in the background: every ${String(everyMinutes)} minutes during your hours it sends "${SCOUT_CYCLE_PROMPT}" in this chat itself, so you never need to start one.`,
  'When the user asks when the next check is, or whether anything runs in the background, call `apiary_status`.',
  '`tka` is a command on your PATH (a wrapper Apiary wrote); every `tka …` below runs in your shell as written. The subagents `tka-judge`, `tka-check` and `tka-updates` are installed for you.',
  ...blockedLines(SCOUT_BLOCKED),
  'Apiary tools: `set_activity` (the words below, while you work), `set_attention` / `clear_attention` (the badge on your icon), `note_put` / `note_list` (your notes).',
  '',
].join('\n')

/**
 * Without `--tier`, `tka list --json` answers every digest section. A note's text follows `--`, so
 * argparse never reads "--clear" or "-x" as an option.
 */
export const SCOUT_TICKETS: ResidentTickets = {
  listArgv: ['{bin:tka}', 'list', '--json', '--limit', '20'],
  actionCommand: (a) => {
    const iid = String(a.iid)
    switch (a.kind) {
      case 'note': return { argv: ['{bin:tka}', 'note', iid, '--'], data: [a.text] }
      case 'clearNote': return { argv: ['{bin:tka}', 'note', iid, '--clear'], data: [] }
      case 'backlog': return { argv: ['{bin:tka}', 'backlog', iid], data: [] }
      case 'unbacklog': return { argv: ['{bin:tka}', 'unbacklog', iid], data: [] }
    }
  },
}

/** Words the compass draws as fetching (the needle spins) rather than weighing (it sweeps). */
const FETCHING = /\bsync/i

/** Scout: the vendored `tka` CLI (`resources/residents/tka`) run hourly: ranked picks, and the comments you should not miss. */
export function createScout(deps: KindDeps): ResidentKind {
  const probe = new ToolProbe(deps.exec)
  const tkaDir = (): string => deps.resourceDir('tka')
  const script = (): string => `${tkaDir()}/bin/tka`
  /** Invalidated by `prepare`, which reads `tka --help` again. Null until then: nothing is reported missing. */
  let missingSubs: string[] | null = null
  const systemPrompt = (name: string, cycleMinutes = SCOUT_CYCLE_MINUTES): string =>
    scoutPreamble(name, cycleMinutes) + deps.files.readText(`${tkaDir()}/RESIDENT.md`)
  const checkSubcommands = async (space: string): Promise<void> => {
    let help: string
    try {
      help = await deps.exec('python3', [script(), '--help'], space)
    } catch (e) {
      deps.warn?.('tka --help failed', { error: errorMessage(e) })
      missingSubs = null
      return
    }
    const have = new Set(subcommandsFromHelp(help))
    if (have.size === 0) { missingSubs = null; return }
    missingSubs = subcommandsIn(systemPrompt(''), 'tka').filter((s) => !have.has(s))
    if (missingSubs.length > 0) deps.warn?.('tka lacks subcommands the prompt names', { missing: missingSubs.join(',') })
  }
  return {
    id: SCOUT_KIND,
    defaults: {
      name: 'Scout',
      enabled: false,
      model: 'sonnet',
      digestModel: 'haiku',
      schedule: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
      pauseAboveUsagePercent: 70,
      ...RESIDENT_FIELD_DEFAULTS,
      permissionMode: 'auto',
    },
    blurb: 'Scouts your GitLab tickets: which to pick up next, and the comments you should not miss.',
    appearance: { glyph: 'compass', palette: 'ember', animation: 'seek' },
    phaseOf: (activity) => (FETCHING.test(activity) ? 'fetch' : 'think'),
    progress: (space, now) => {
      let text: string
      try {
        text = deps.files.readText(`${space}/tka/state/progress.json`)
      } catch {
        return null
      }
      return tkaProgress(text, now)
    },
    capabilities: ['space.notes', 'apiary.status', 'resident.attention', 'sessions.read', 'workspace.open'],
    toolPolicy: { disallowedTools: SCOUT_BLOCKED.map((b) => b.tool) },
    pathFirst: (space) => `${space}/bin`,
    digests: false,
    optionFields: [
      { key: 'project', label: 'GitLab project', help: 'GitLab project path (group/project) or its URL', input: 'text', required: true, linksReferences: true },
      { key: 'repoPath', label: 'Local clone', help: 'Your local clone: read for work you started and dropped, and to check whether old bugs still apply', input: 'folder', required: true },
      { key: 'username', label: 'GitLab username', help: 'Your GitLab username (defaults to glab\'s login)', input: 'text', required: false },
      { key: 'leads', label: 'Leads', help: 'GitLab usernames whose tickets weigh more, separated by commas', input: 'text', required: false },
      { key: 'pauseJudgingAtWeekly', label: 'Pause judging at weekly usage', help: `Judging tickets and checking old bugs stop while your Claude weekly usage is at or above this percent (0 never pauses); new comments are still sorted. Needs the Claude usage item in the status bar. Default ${TKA_WEEKLY_PAUSE}`, input: 'text', required: false },
      { key: 'judgeBudget', label: 'Tickets judged per cycle', help: `How many tickets the judging agents read each hourly cycle (uses your Claude usage); the daily sweep reads four times as many. Default ${TKA_JUDGE_BUDGET}`, input: 'text', required: false },
    ],
    quickActions: [
      { id: 'for-you', label: 'What\'s for me', description: 'Lists new comments on your tickets that need your reply; empty means none do.', doing: 'Reading new comments', opensPopup: true, run: { kind: 'command', argv: ['{bin:tka}', 'highlights'] } },
      { id: 'picks', label: 'Top picks', description: 'Shows the ten tickets Scout ranks as best to pick up next, and why.', doing: 'Ranking tickets', opensPopup: true, run: { kind: 'command', argv: ['{bin:tka}', 'list', '--limit', '10'] } },
      { id: 'seen-all', label: 'Mark updates read', description: "Clears Scout's highlighted comments, so the badge stops counting them.", doing: 'Clearing highlights', opensPopup: false, run: { kind: 'command', argv: ['{bin:tka}', 'seen', '--all'] } },
      { id: 'check-now', label: 'Scout now', description: 'Runs a full Scout cycle now: syncs tickets, judges new ones and sorts new comments.', doing: SCOUT_CYCLE_DOING, opensPopup: false, run: { kind: 'prompt', text: SCOUT_CYCLE_PROMPT } },
      {
        id: ERASE_ACTION_ID, label: 'Erase stored data', description: 'Deletes everything this resident keeps on this computer.', doing: 'Erasing what it keeps', opensPopup: false,
        confirm: 'Scout forgets every ticket, comment and judgment it keeps on this Mac, and its chat. Nothing in GitLab changes; the next check reads your tickets afresh.',
        run: { kind: 'command', argv: ['{bin:tka}', 'erase', '--yes'] },
      },
    ],
    programData: {
      pruneArgv: (days) => ['{bin:tka}', 'prune', '--older-than-days', String(days)],
      exportArgv: ['{bin:tka}', 'export'],
      exportFile: 'tka.json',
      eraseArgv: ['{bin:tka}', 'erase', '--yes'],
      dirs: (space) => [`${space}/tka/state`],
    },
    bins: { tka: () => ['python3', script()] },
    tickets: SCOUT_TICKETS,
    beforeCycle: (config, space, usage) => {
      if (!cloneAndProjectSet(config.options)) return
      try {
        deps.files.writeJson(`${space}/tka/usage.json`, tkaUsageFile(usage.weeklyPercent, Date.now()))
      } catch (e) {
        deps.warn?.('could not write tka usage.json', { error: errorMessage(e) })
      }
    },
    cycle: { everyMinutes: SCOUT_CYCLE_MINUTES, prompt: SCOUT_CYCLE_PROMPT, doing: SCOUT_CYCLE_DOING },
    pending: { argv: ['{bin:tka}', 'highlights', '--pending'], everyMinutes: HIGHLIGHTS_CHECK_MINUTES, read: highlightsPending, showAction: 'for-you' },
    instantMatches: false,
    setup: (config: ResidentConfig) => {
      if (optionOf(config.options, 'project') === '') return 'Set the GitLab project in Settings'
      if (parseGitlabProject(optionOf(config.options, 'project')) === null) return 'The GitLab project should look like group/project'
      if (optionOf(config.options, 'repoPath') === '') return 'Choose your local clone in Settings'
      const missing = probe.missing()
      if (missing === 'python3') return 'Install Python 3'
      if (missing === 'glab') return 'Run `glab auth login` in a terminal'
      return missingSubs !== null && missingSubs.length > 0 ? `tka is missing: ${missingSubs.join(', ')}` : null
    },
    env: (_config, space) => ({
      TKA_CONFIG: `${space}/tka/config.json`,
      TKA_STATE_DIR: `${space}/tka/state`,
      PATH: `${space}/bin:${deps.searchPath()}`,
    }),
    prepare: async (config, space) => {
      deps.files.ensureDir(`${space}/bin`)
      deps.files.writeExecutable(`${space}/bin/tka`, pythonWrapper(script()))
      deps.files.writePrivateJson(`${space}/${CLAUDE_SETTINGS_FILE}`, pathFirstSettings(`${space}/bin`, `${deps.resourceDir('regent')}/clock-hook.mjs`))
      deps.files.ensureDir(`${space}/.claude/agents`)
      for (const agent of TKA_AGENTS) {
        deps.files.writePrivateText(`${space}/.claude/agents/${agent}.md`, deps.files.readText(`${tkaDir()}/agents/${agent}.md`))
      }
      if (cloneAndProjectSet(config.options)) {
        deps.files.ensureDir(`${space}/tka`)
        deps.files.writeJson(`${space}/tka/config.json`, tkaConfigFor(config.options))
      }
      await Promise.all([probe.refresh(space), checkSubcommands(space)])
    },
    systemPrompt,
  }
}
