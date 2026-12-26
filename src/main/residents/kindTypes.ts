import type { TicketAction } from '@shared/domain/residentTickets'
import type { ResidentAppearance, ResidentConfig, ResidentKindId, ResidentOptionField, ResidentPending, ResidentPhase, ResidentProgress } from '@shared/domain/residents'

/** A group of Apiary tools (`mcp/tools.ts`). A kind's token sees only the groups it declares. */
export type ResidentCapability =
  | 'sessions.read' | 'workspace.read' | 'workspace.open' | 'space.notes' | 'apiary.status' | 'resident.attention'
  | 'gitlab.approve' | 'sessions.drive' | 'residents.delegate' | 'slack.post'
  | 'proactive.offer' | 'gitlab.read' | 'gitlab.ci'

/**
 * What a quick action does. A prompt is sent to the resident's chat as if typed; a command runs
 * the argv (after `{option:<key>}` and `{bin:<name>}` are expanded, `quickActions.ts`) and its
 * output is added to the chat, with no model involved.
 */
export type ResidentQuickActionRun = { kind: 'prompt'; text: string } | { kind: 'command'; argv: string[] }

/** What the approval card names, read by main from GitLab, never supplied by the agent. */
export interface MrHead {
  title: string
  targetBranch: string
  sha: string
}

/**
 * How main approves an MR for a kind with `gitlab.approve` (`approve_mr`): it reads the MR with
 * `readArgv`, asks the user, then writes a one-call nonce to `nonceFile`, runs `approveArgv` with
 * the nonce in `nonceEnv`, and deletes the file. Argvs may use `{bin:<name>}`.
 */
export interface ResidentApproval extends ResidentNonce {
  readArgv: (iid: number) => string[]
  /** The MR from `readArgv`'s stdout, or null when it is not there. */
  parseHead: (stdout: string) => MrHead | null
  approveArgv: (iid: number) => string[]
}

/** A one-call nonce: written to `nonceFile` just before an allowed write, passed in `nonceEnv`, deleted after. */
export interface ResidentNonce {
  nonceFile: (space: string) => string
  nonceEnv: string
}

/** A write `request_user_action` may ask the user for. Only `body` comes from the agent, shown verbatim. */
export type UserAction =
  | { kind: 'publish_drafts'; iid: number }
  | { kind: 'reply'; iid: number; discussionId: string; body: string }
  | { kind: 'resolve'; iid: number; discussionId: string }

/**
 * How main runs `request_user_action` for a kind (capability `gitlab.approve`): it runs each of
 * `readArgvs`, builds the card from their stdouts (facts from GitLab, never the agent's words),
 * asks the user, and only on Allow runs `actArgv` with a one-call nonce. A reply's body goes
 * through `bodyFile`, deleted after. Argvs may use `{bin:<name>}`.
 */
export interface ResidentUserActions extends ResidentNonce {
  readArgvs: (action: UserAction) => string[][]
  /** The card's text from the reads, or why there is nothing to ask (no drafts, an unreadable answer). */
  card: (action: UserAction, outputs: string[]) => { summary: string } | { problem: string }
  actArgv: (action: UserAction, bodyFile: string) => string[]
  bodyFile: (space: string) => string
}

/**
 * One ticket write split by trust. `argv` is the kind's own template: it is expanded (`{bin:…}`,
 * `{option:…}`), so it must hold only fixed words and numbers the guard proved. `data` is the
 * person's text (a note), appended after the expansion, each item one argv element, never expanded.
 */
export interface TicketCommand {
  argv: readonly string[]
  data: readonly string[]
}

/**
 * A ticket list the kind's program keeps (Scout's `tka`): `listArgv`'s stdout is a `TicketList` as
 * JSON, and `actionCommand` changes one ticket. Run with execFile, no shell.
 */
export interface ResidentTickets {
  listArgv: readonly string[]
  actionCommand: (action: TicketAction) => TicketCommand
}

export interface ResidentKindQuickAction {
  id: string
  label: string
  /** One sentence for the badge menu's info icon: what it does and what comes back. Empty shows no icon. */
  description: string
  /** What the pill says from the click until a prompt's model says more, or while a command runs; at most 40 characters. */
  doing: string
  /** Whether the badge's menu opens the popup when it runs it; false for a slow check whose result is the badge's attention. */
  opensPopup: boolean
  /** A destructive action's question: it is then a button in Settings, asked first, and not in the badge menu. */
  confirm?: string
  run: ResidentQuickActionRun
}

/**
 * Personal data the kind's own program keeps in the space (Scout's ticket store), so Settings →
 * Privacy reaches it: the daily retention sweep, "Delete my data" and the export. Argvs may use
 * `{bin:<name>}`.
 */
export interface ResidentProgramData {
  /** Removes what is older than `days`; its stdout is JSON whose `removed` is how many records went. */
  pruneArgv: (days: number) => string[]
  /** Its stdout is everything the program keeps, written as `exportFile` in the resident's export folder. */
  exportArgv: readonly string[]
  exportFile: string
  /** Erases everything the program keeps. */
  eraseArgv: readonly string[]
  /** The space's folders that hold it, emptied by "Delete my data" even when the program cannot run. */
  dirs: (space: string) => string[]
}

/**
 * A kind of resident agent. This is the only place a kind is added: a new one is an entry here
 * (and an id in `RESIDENT_KINDS`), plus any tools of a new capability in `mcp/tools.ts`. The
 * service, the MCP server and the renderer work from these fields alone.
 */
export interface ResidentKind {
  id: ResidentKindId
  /** A new resident's config, less its id. */
  defaults: Omit<ResidentConfig, 'id' | 'kind'>
  /** One line for "Add …" in Settings. */
  blurb: string
  appearance: ResidentAppearance
  /** What kind of work its activity words describe, for a glyph that draws each differently; absent, the phase is always null. */
  phaseOf?: (activity: string) => ResidentPhase | null
  /**
   * How far its current long step has got (`now` in epoch ms), read while it works: the service
   * re-reads it every couple of seconds then, so it must be cheap (a small file in its space).
   */
  progress?: (space: string, now: number) => ResidentProgress | null
  /** Personal data its program keeps, for retention, erasure and export (`ResidentProgramData`). */
  programData?: ResidentProgramData
  capabilities: readonly ResidentCapability[]
  /** Appended to claude's own system prompt; `name` is what the user calls it, `cycleMinutes` how often its cycle runs. */
  systemPrompt: (name: string, cycleMinutes?: number, otherAgents?: boolean) => string
  /** Whether it drives the background digest (`DigestJob`) while on duty. */
  digests: boolean
  /** Its own settings, stored in `ResidentConfig.options` by key. */
  optionFields: readonly ResidentOptionField[]
  /** Its right-click actions, after the common ones the renderer adds. */
  quickActions: readonly ResidentKindQuickAction[]
  /** What `{bin:<name>}` in a command expands to: an argv prefix. */
  bins: Readonly<Record<string, () => string[]>>
  /**
   * Runs just before each cycle prompt goes (scheduled or "Check now"), with what main knows of the
   * user's Claude usage then: Scout writes it for `tka`, which pauses judging above a set share.
   */
  beforeCycle?: (config: ResidentConfig, space: string, usage: { weeklyPercent: number | null }) => void
  /** A prompt sent to its chat every `everyMinutes` (or the resident's `cycleEveryMinutes`) while on duty, enabled, idle and set up. */
  cycle?: { everyMinutes: number; prompt: string; doing: string }
  /**
   * What waits on the user to finish (`ResidentPending`): a command main runs after each answer and
   * every `everyMinutes` while the resident is enabled and set up; `read` turns its stdout into the
   * count, or null for nothing. `showAction` is the quick action that shows them in the chat.
   */
  pending?: { argv: readonly string[]; everyMinutes: number; read: (stdout: string) => ResidentPending | null; showAction?: string }
  /** A command main runs after each cycle turn ends; its stdout goes to `ResidentService.onKindSignals` listeners. Argv may use `{bin:<name>}`. */
  signals?: { argv: readonly string[] }
  /** Whether a message that looks up a session gets the index's matches at once (`instantMatches.ts`). */
  instantMatches: boolean
  /** What is missing before it can work ("Set the GitLab project in Settings"), or null. Synchronous: it reads what `prepare` last found. */
  setup: (config: ResidentConfig) => string | null
  /**
   * Tools its claude may not use, passed as `--disallowedTools` in every permission mode: what it
   * must never do on its own (a write to GitLab, a push) even when text it read asks for it.
   */
  toolPolicy?: { disallowedTools: readonly string[] }
  /** How `approve_mr` runs; a kind with the `gitlab.approve` capability has one. */
  approval?: ResidentApproval
  /** How `request_user_action` reads, shows and runs a write the user must allow. */
  userActions?: ResidentUserActions
  /**
   * A folder its claude's Bash tool must find commands in before the user's own PATH. `prepare`
   * writes `<space>/claude-settings.json` (`pathFirstSettings`) and claude is started with `--settings`.
   */
  pathFirst?: (space: string) => string
  /**
   * Its claude refuses tools by what started the turn (`shared/turnGuard.ts`): `prepare` writes
   * `<space>/claude-settings.json` (`turnGuardSettings`, a PreToolUse hook) and claude is started
   * with `--settings`; the service writes `<space>/turn.json` before each turn.
   */
  turnGuard?: true
  /** Its ticket list, which the popup's Tickets tab shows and edits (`residentTickets.ts`). */
  tickets?: ResidentTickets
  /** Extra environment for its claude and its commands. */
  env?: (config: ResidentConfig, space: string) => Record<string, string> | Promise<Record<string, string>>
  /**
   * Gets its space and what `setup` reads ready: writes the files its program reads and looks for
   * its binaries. The service runs it when the resident is first seen, when its options change and
   * on each re-check while `setup` still reports something, and starts claude and commands only
   * after it settled. `space` exists. It must not throw for a missing tool; `setup` says so.
   */
  prepare?: (config: ResidentConfig, space: string) => Promise<void>
}
