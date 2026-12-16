import { ASK_BEFORE_ACTING, CARD_LIMIT_MINUTES, MR_DESK_KIND } from '@shared/domain/residents'
import type { ResidentConfig } from '@shared/domain/residents'
import { RESIDENT_FIELD_DEFAULTS } from '@shared/settings/residents'
import type { ResidentKind } from '../kindTypes'
import { errorMessage } from '@shared/errors'
import { CLAUDE_SETTINGS_FILE, pathFirstSettings } from '../claudeSettings'
import type { KindDeps } from './kindDeps'
import { mraConfigFor, mraConfigured, optionOf } from './mrDeskConfig'
import { ToolProbe } from './mrDeskTools'
import { parseGitlabProject } from '@shared/mentions/gitlabProject'
import { MR_DESK_BLOCKED, MR_DESK_DISALLOWED } from './mrDeskMra'
import { blockedLines, pythonWrapper, subcommandsFromHelp, subcommandsIn } from './cliTools'
import { MR_DESK_USER_ACTIONS, draftsPending, mrHeadOf } from './mrDeskActions'

/** How often the badge re-reads the drafts from GitLab between answers (one call per MR with drafts). */
const DRAFTS_CHECK_MINUTES = 10

const CYCLE_PROMPT = 'Run one MR desk cycle.'
const CYCLE_DOING = 'Checking your MRs'
const CYCLE_DEFAULT_MINUTES = 15

/** Apiary's part of the prompt: who it is here and the tools Apiary gives it. The rest is `RESIDENT.md`. */
const preamble = (name: string, everyMinutes: number): string => [
  `You are ${name}, the user's MR desk, living inside Apiary.`,
  `Apiary runs your cycle in the background: every ${String(everyMinutes)} minutes during your hours it sends "${CYCLE_PROMPT}" in this chat itself, so you never need to start one.`,
  'When the user asks when the next check is, or whether anything runs in the background, call `apiary_status`: it says how often the cycle runs, when the next one is and whether one is running. Never say nothing runs in the background.',
  '`mra` is a command on your PATH (a wrapper Apiary wrote); every `mra …` below runs in your shell as written.',
  'Approve only with the Apiary tool `approve_mr`: it approves an MR the user named in this chat, at once unless they turned cards on in Settings (then it asks on a card first). `glab` writes and `git push` are blocked for you.',
  'Draft comments are yours to write: `mra draft add|list|edit|move|delete` (only the user sees a draft). A reply inside an existing thread is a draft too: `mra draft add <ref> --reply-to <discussion id> --body-file <f>`, no approval needed; offer that when the user wants to review a reply before it goes out. Publishing drafts, posting a reply at once and resolving a thread go only through the Apiary tool `request_user_action` (`publish_drafts`, `reply` with the exact body, `resolve`), only for what the user asked. With no cards (the default) Apiary resolves their own threads at once, and publishes or replies at once on an MR they named in this chat, refusing any other; with cards on it shows them a card and runs it only if they allow it. Read GitLab with `mra api <path>`.',
  ...blockedLines(MR_DESK_BLOCKED),
  'When asked what you may run, `apiary_status` lists the permissions your claude was started with.',
  'Apiary tools: `set_activity` (a few words while you work), `set_attention` / `clear_attention` (the badge on your icon), `note_put` / `note_list` (your notes).',
  '',
].join('\n')

/** The MR desk: the vendored `mra` CLI (`resources/residents/mra`) run on a 15-minute cycle by a chat with full tools. */
export function createMrDesk(deps: KindDeps): ResidentKind {
  const probe = new ToolProbe(deps.exec)
  const mraDir = (): string => deps.resourceDir('mra')
  const script = (): string => `${mraDir()}/bin/mra`
  /** Invalidated by `prepare`, which reads `mra --help` again. Null until then: nothing is reported missing. */
  let missingSubs: string[] | null = null
  const systemPrompt = (name: string, cycleMinutes = CYCLE_DEFAULT_MINUTES): string =>
    preamble(name, cycleMinutes) + deps.files.readText(`${mraDir()}/RESIDENT.md`)
  const checkSubcommands = async (space: string): Promise<void> => {
    let help: string
    try {
      help = await deps.exec('python3', [script(), '--help'], space)
    } catch (e) {
      deps.warn?.('mra --help failed', { error: errorMessage(e) })
      missingSubs = null
      return
    }
    const have = new Set(subcommandsFromHelp(help))
    if (have.size === 0) { missingSubs = null; return }
    missingSubs = subcommandsIn(systemPrompt(''), 'mra').filter((s) => !have.has(s))
    if (missingSubs.length > 0) deps.warn?.('mra lacks subcommands the prompt names', { missing: missingSubs.join(',') })
  }
  return {
    id: MR_DESK_KIND,
    defaults: {
      name: 'MR Desk',
      enabled: false,
      model: 'opus',
      digestModel: 'haiku',
      schedule: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
      pauseAboveUsagePercent: 70,
      ...RESIDENT_FIELD_DEFAULTS,
      permissionMode: 'auto',
    },
    blurb: 'Watches the GitLab MRs you review, reviews new ones and tells you which are ready to approve.',
    appearance: { glyph: 'honeypot', palette: 'amber', animation: 'stir' },
    capabilities: ['space.notes', 'apiary.status', 'resident.attention', 'sessions.read', 'workspace.open', 'gitlab.approve'],
    toolPolicy: { disallowedTools: MR_DESK_DISALLOWED },
    approval: {
      readArgv: (iid) => ['{bin:mra}', 'ready', `!${String(iid)}`],
      parseHead: mrHeadOf,
      approveArgv: (iid) => ['{bin:mra}', 'approve', `!${String(iid)}`],
      nonceFile: (space) => `${space}/mra/state/approve.nonce`,
      nonceEnv: 'MRA_APPROVE_NONCE',
    },
    userActions: MR_DESK_USER_ACTIONS,
    pathFirst: (space) => `${space}/bin`,
    digests: false,
    optionFields: [
      { key: 'project', label: 'GitLab project', help: 'GitLab project path (group/project) or its URL', input: 'text', required: true, linksReferences: true },
      { key: 'repoPath', label: 'Local clone', help: 'Your local clone, used for review worktrees', input: 'folder', required: true },
      { key: 'username', label: 'GitLab username', help: 'Your GitLab username (defaults to glab\'s login)', input: 'text', required: false },
      {
        key: ASK_BEFORE_ACTING, label: 'Ask before acting on GitLab', input: 'choice', required: false,
        choices: [
          { value: '', label: 'No cards' },
          { value: 'on', label: 'Card, wait until I answer' },
          ...CARD_LIMIT_MINUTES.map((m) => ({ value: String(m), label: `Card, give up after ${String(m)} minutes` })),
        ],
        help: 'No cards: it resolves your own threads, and approves, publishes and replies only on MRs you named in this chat, even hours later. A card asks you to Allow each; one that gives up does nothing.',
      },
    ],
    quickActions: [
      { id: 'desk', label: 'Show the desk', description: 'Shows every MR the desk watches, grouped by what each waits on.', doing: 'Reading the desk', opensPopup: true, run: { kind: 'command', argv: ['{bin:mra}', 'desk'] } },
      { id: 'stats-week', label: 'Stats: last week', description: "Counts last week's MRs: opened, reviewed, approved and merged.", doing: "Counting last week's MRs", opensPopup: true, run: { kind: 'command', argv: ['{bin:mra}', 'stats', 'week'] } },
      { id: 'stats-month', label: 'Stats: last month', description: "Counts last month's MRs: opened, reviewed, approved and merged.", doing: "Counting last month's MRs", opensPopup: true, run: { kind: 'command', argv: ['{bin:mra}', 'stats', 'month'] } },
      { id: 'check-now', label: 'Check my MRs now', description: 'Runs a desk cycle now: reads new comments, pipelines and approvals on your MRs.', doing: CYCLE_DOING, opensPopup: false, run: { kind: 'prompt', text: CYCLE_PROMPT } },
      {
        id: 'baseline', label: 'Mark the backlog as seen', description: "Marks every MR's current state as seen, so only later changes are reported.", doing: 'Marking the backlog as seen', opensPopup: true,
        run: { kind: 'prompt', text: 'Run `mra baseline` and tell me what it marked.' },
      },
      {
        id: 'erase-data', label: 'Erase stored data', description: 'Deletes everything this resident keeps on this computer.', doing: 'Erasing what it keeps', opensPopup: false,
        confirm: 'The MR desk forgets the merge requests it watches and what it noted about them on this Mac, and its chat. Your drafts and comments on GitLab are untouched.',
        run: { kind: 'command', argv: ['{bin:mra}', 'erase', '--yes'] },
      },
    ],
    programData: {
      pruneArgv: (days) => ['{bin:mra}', 'prune', '--older-than-days', String(days)],
      exportArgv: ['{bin:mra}', 'export'],
      exportFile: 'mra.json',
      eraseArgv: ['{bin:mra}', 'erase', '--yes'],
      dirs: (space) => [`${space}/mra/state`],
    },
    bins: { mra: () => ['python3', script()] },
    cycle: { everyMinutes: CYCLE_DEFAULT_MINUTES, prompt: CYCLE_PROMPT, doing: CYCLE_DOING },
    signals: { argv: ['{bin:mra}', 'signals', '--json'] },
    pending: { argv: ['{bin:mra}', 'drafts'], everyMinutes: DRAFTS_CHECK_MINUTES, read: draftsPending },
    instantMatches: false,
    setup: (config: ResidentConfig) => {
      if (optionOf(config.options, 'project') === '') return 'Set the GitLab project in Settings'
      if (parseGitlabProject(optionOf(config.options, 'project')) === null) return 'The GitLab project should look like group/project'
      if (optionOf(config.options, 'repoPath') === '') return 'Choose your local clone in Settings'
      const missing = probe.missing()
      if (missing === 'python3') return 'Install Python 3'
      if (missing === 'glab') return 'Run `glab auth login` in a terminal'
      return missingSubs !== null && missingSubs.length > 0 ? `mra is missing: ${missingSubs.join(', ')}` : null
    },
    env: (_config, space) => ({
      MRA_CONFIG: `${space}/mra/config.json`,
      MRA_STATE_DIR: `${space}/mra/state`,
      PATH: `${space}/bin:${deps.searchPath()}`,
    }),
    prepare: async (config, space) => {
      deps.files.ensureDir(`${space}/bin`)
      deps.files.writeExecutable(`${space}/bin/mra`, pythonWrapper(script()))
      deps.files.writePrivateJson(`${space}/${CLAUDE_SETTINGS_FILE}`, pathFirstSettings(`${space}/bin`, `${deps.resourceDir('regent')}/clock-hook.mjs`))
      if (mraConfigured(config.options)) {
        deps.files.ensureDir(`${space}/mra`)
        deps.files.writeJson(`${space}/mra/config.json`, mraConfigFor(config.options))
      }
      await Promise.all([probe.refresh(space), checkSubcommands(space)])
    },
    systemPrompt,
  }
}
