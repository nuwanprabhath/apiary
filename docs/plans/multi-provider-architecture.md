# Multi-provider Apiary: Claude Code, Antigravity and Codex

Status: approved by the owner on 2026-12-23. The owner's answers, and the results of the `agy` experiments (version
1.6.3), are built in. Carried out in 2.0.0 and 2.1.0; [providers.md](../architecture/providers.md) says how it works now.

Companion files: [workstream briefs](multi-provider/workstreams.md), [file ownership](multi-provider/ownership.md),
[Antigravity experiments and test checklist](multi-provider/antigravity.md).

## 1. One page for the owner

### What you get

- Start a session with **Claude Code or Antigravity** in any pane, side by side. Codex appears in Settings as "not
  available yet".
- An Antigravity chat inside Apiary: streamed replies, tool calls, permission cards, its questions, model and mode
  menus, slash commands, images, Stop. It drives the official, unmodified `agy` over ACP, its own protocol for this. An
  Antigravity terminal pane runs its normal screen.
- Those sessions sit in the same sidebar, tabs, search and restore as today's. Every tab shows which agent it uses, by
  letters in a shape, not by colour.
- **Switch in the chat:** pick another agent, a popup shows a handover note you can edit, confirm, and you carry on in a
  new linked chat in the same place. The note is already sent.
- **Both usage meters** in the status bar when both are on. Antigravity's comes from `agy usage --json`.
- Settings → Providers: switch on, program path, default model, and one global default provider.
- Regent, MR Desk and Scout run on Claude first, and can search, read, start and drive every provider's sessions, once
  you agree that this sends their text to Anthropic.
- If you use only Claude, nothing changes. Other providers are off until you switch them on.

### Main decisions

| Decision | Why |
| --- | --- |
| Antigravity chat uses `agy acp`; its terminal pane uses the normal `agy` screen | Google's terms name both as allowed; no tokens or private endpoints are touched |
| Apiary writes its own **journal** of each non-Claude conversation | agy's own files are undocumented; with a journal, today's sidebar, search, transcript, digests and Regent tools work almost unchanged |
| Claude's chat engine moves behind an interface and is not rewritten | It carries years of measured fixes; a common rewrite would risk them |
| A session belongs to one provider for good; switching starts a linked new one | The formats differ, and converting transcripts would invent history |
| The agent you leave writes the note; Apiary's own draft is there at once and is used if it cannot | Better notes when possible, and no waiting when the agent is offline or out of quota |
| Residents, themes, pets, digests and `/btw` stay on Claude at first | They rely on tool blocking that only Claude is proven to have |
| Whether a feature is offered is data, per provider and per surface | One table to read and test, not checks spread through the screens |

### Waves

| Wave | Who | What | Runs | Model | Size |
| --- | --- | --- | --- | --- | --- |
| 1 | W1, six steps | Contract split; types; database and journal; settings and registry; channels and syncing; ACP client, fakes, badge | serial | step 1 Haiku, rest Sonnet | L |
| 2a | A | Claude moves behind the adapter | alone | Sonnet | L |
| 2b | B1, B2 | Antigravity chat and its conversations; its terminal, screen and usage meter | parallel | Sonnet | L, M |
| 2b | C1, C2 | Sessions, schedules, switching; residents' tools, helpers, privacy | parallel | Sonnet | L, M |
| 2c | J | Tests that need A, B and C together | alone | Sonnet | S |
| 3 | D, E1, E2 | Settings and status bar; chat; sidebar, tabs, menus, switch popup | parallel | Sonnet | M, M, L |
| 3 | F | End-to-end tests, real-`agy` checks, docs | parallel | Haiku | M |

Main can be released after every wave. Until the last one, **nobody can switch Antigravity on**: `RELEASED_PROVIDERS`
holds only Claude, and the lead adds Antigravity in a commit of its own once Wave 3 and the real-`agy` checklist have
passed.

The `agy` experiments are done. Still open: a signed-out or API-key account, sign-in over SSH, and everything about
Codex.

### The owner's answers

| # | Question | Answer |
| --- | --- | --- |
| 1 | Codex | Not installed. OpenAI's terms are accepted, but Codex stays "not available yet" |
| 2 | Claude helpers reading Antigravity chats, which sends their text to Anthropic | Apiary asks once; off until agreed (4.8) |
| 3 | Claude writes the handover note, using some quota | Yes. For when a limit is hit, the popup can add the recent conversation itself, with no model, as `/export` does (8.3) |
| 4 | New Antigravity terminals start in agy's default mode, which runs commands without asking | Keep it, and say so in Settings. As with Claude, the chat's mode menu offers agy's own modes, so the person can change it |

### Main risks

1. `agy` changes often and updates itself. Tests use fakes, a real-`agy` suite records the version checked, and an
   unknown message is ignored and logged, never fatal.
2. Wave 1 and stream A touch the code every Claude user relies on. Both must keep existing tests unedited except where a
   named signature changes.
3. The same Antigravity conversation open in two programs **silently loses messages** (seen in the experiments). Apiary
   keeps one at a time, but it cannot see every `agy` you start yourself, and the chat says so.
4. When Google is out of capacity, `agy` can stay silent for minutes. The chat shows how long, with Stop.

## 2. Decisions

"Lead" numbers refer to the lead's decision list. Deviations are marked.

| # | Decision | Reason and consequence |
| --- | --- | --- |
| D1 | Capabilities per provider and surface; run time may only **narrow** them (Lead 1) | A CLI that reports less loses a control. One that reports more changes nothing until someone tests it and edits the table |
| D2 | `agy acp` for chat, TUI for terminals, no `-p` in the first version (Lead 2) | No background job needs it. `-p` without a mode **ran a command unasked**, so a guard test refuses any `-p` call that does not pass explicit deny rules |
| D3 | `ChatEngine` is the public surface of today's `ChatSession` (Lead 3) | Claude keeps `reduce` in `chat/protocol.ts`. `foldChatEvent` serves the others |
| D4 | Pruning, file stamps and upserts are scoped by provider (Lead 4) | An empty or failed scan of one source cannot remove another's rows |
| D5 | **Apiary-owned journal** per non-Claude session (new) | See section 5.3. Existing readers stay as they are, and `transcriptReader.ts` (399 of 400 lines) is not touched |
| D6 | Switching is a linked new session with a handover note, confirmed in one popup (owner) | Section 8.3. The link is stored in a small table; the old session is never changed |
| D7 | `claudeBin` stays the one home of Claude's path (**deviation**) | A copy under `providers.claude` gives two sources of truth and breaks downgrade. The screen still shows it under Providers |
| D8 | **No settings version bump** (**deviation** from "settings migration") | Every new key has a default that equals today's behaviour. A bump would also run `migrateToV4` again, which `migrateSettings` calls for any older file, and could grant consents nobody gave |
| D9 | `ProviderId` is a closed union, not a branded string | It allows exhaustive `Record<ProviderId, …>`; a new provider does not compile until each table has an entry |
| D10 | A provider that cannot enforce a `LaunchPolicy` refuses the launch (Lead 7) | An investigation can never run unguarded because someone chose another provider |
| D11 | One new consent, `helpersReadAntigravity`, for every Claude helper (Lead 9) | It uses today's consent list, dialog and gate as they are. Section 4.8 |
| D12 | Own ACP client of about 200 lines, not `@agentclientprotocol/sdk` | The SDK has `zod` as a peer dependency, and the repo does not use Zod (Lead 10) |
| D13 | ACP protocol version 1 only | Version 2 is a preview and "not frozen" |
| D14 | The utility and assistant providers are two constants, both Claude (Lead 7, 8) | A setting with one possible value is noise. A setting can replace them when a second provider qualifies |
| D15 | The fakes, the ACP client and the journal are built in Wave 1 (**deviation** from streams B and F) | Several later streams need them to test at all |
| D16 | Stream A runs alone; B, C and E are each split in two; Codex's stub is part of Wave 1 (**deviation**) | The others are only reachable through A. Each whole letter would outgrow one agent session |
| D17 | One `agy acp` process per open chat | It matches today's one process per chat, so stop, isolation and memory limits apply unchanged |
| D18 | Apiary answers no ACP `fs/*` or `terminal/*` request | It does not advertise them. The experiments never saw agy need one |
| D19 | The confirm button is the consent for a handover; nothing is stored | The person sees the whole text and its recipient each time, which is stronger than a remembered yes. Main refuses a switch that does not name the recipient the popup showed |
| D20 | Antigravity's meter is its own status-bar plugin, fed only by `agy usage --json` (owner) | The registry already runs several plugins. It asks the program, never a token or a private endpoint |
| D21 | One live surface per conversation, enforced by Apiary | Two at once lose a turn without an error. No `surface` column is needed: any surface can continue once the other has stopped |
| D22 | An existing Antigravity chat always opens with `session/load`, never `session/resume` | It takes 2 to 3 s, picks up whatever a terminal or another program added, and leaves one path to test |

## 3. Coupling map

Paths are under `src/`. The full audits hold line numbers for every place.

| Area | Where Claude is assumed today | How this plan handles it |
| --- | --- | --- |
| Session files | `main/sources/claudeProjects.ts`, `main/scanner/sessionScanner.ts` | `SessionSource` widened; the journal gives other providers the same shape |
| Refresh | `main/sessions/sessionCatalog.ts` calls `extractMeta` itself on scoped passes | Goes through `source.readMeta` |
| Database | `main/store/sessionStore.ts`: no provider; `removeMissing` looks at all rows | Provider column, scoped prune |
| Ids | UUID is the session id, the file name and the pty id | Kept: agy ids are UUIDs. Codex: not known yet |
| Command lines | `main/pty/resumeCommand.ts`, used by `terminalService.ts`, `chatManager.ts` | Called only from the Claude launch part |
| Chat protocol | `main/chat/{protocol,chatSession,claudeProcess}.ts` | Behind `ProviderChat` |
| Screen reading | `shared/{activity,terminalPrompt,terminalNotice,typedInput,claudeSuspend}.ts`, called from five places | `ScreenProfile` by provider |
| Which session a terminal is on | `main/claude/claudeSessionTracker.ts` reads Claude's pid files | Asks the pty's provider |
| Accounts | `main/accounts/`; `launchEnv` carries `CLAUDE_CONFIG_DIR` and a token | Claude only. This environment never reaches another program |
| Helpers | `main/claude/claudeOneShot.ts` for themes, pets, digests, history scan, `/btw` | Reached through the utility provider |
| Residents' tools | `residents/mcp/{tools,deskTools,resumeLine}.ts`, `desk/deskControls.ts`; `scopeToAccount` in `app/residentsContainer.ts` narrows what they see | Tools name and take a provider; the same narrowing applies the consent |
| Renderer | "+" menus, model and mode menus, `/btw`, `/mcp`, `/login`, account items, wording | Capability checks and a provider label |
| Full files | `shared/ipc/contract.ts` is at 400 of 400 lines | Split first |

## 4. The provider abstraction

These blocks were type-checked against the repo's strict settings. Doc comments in the code will be fuller; here they
carry only the rules.

### 4.1 Identity, capabilities and state (shared)

The id lives in `ids.ts`, so `chat.ts`, `session.ts` and `privacy.ts` can use it without an import cycle.

```ts
// file: src/shared/domain/ids.ts (added)
export const PROVIDER_IDS = ['claude', 'antigravity', 'codex'] as const
/** Closed on purpose: a new provider does not compile until every table keyed by it has its entry. */
export type ProviderId = (typeof PROVIDER_IDS)[number]
export function isProviderId(v: unknown): v is ProviderId {
  return PROVIDER_IDS.some((id) => id === v)
}
```

```ts
// file: src/shared/domain/provider.ts
import { isRecord } from '../guards'
import type { Guard } from '../ipc/guards'
import type { ChatEffort, ChatModelInfo, ChatPermissionMode } from './chat'
import { isProviderId, type ProviderId, type SessionId } from './ids'
import type { NewSessionInfo } from './session'

export interface TerminalCapabilities {
  fork: boolean
  /** Apiary can type `/rename` into it. */
  rename: boolean
  /** Playbooks and the escalate tool reach it. */
  playbooks: boolean
  /** Ctrl+Z needs the suspend warning. */
  suspendGuard: boolean
  /** How Apiary knows it is busy or waiting: read off its screen, or output only. */
  state: 'screen' | 'output'
}

export interface ChatCapabilities {
  fork: boolean
  /** A message sent mid-turn joins that turn. */
  steer: boolean
  sendNow: boolean
  permissionModes: readonly ChatPermissionMode[]
  efforts: readonly ChatEffort[]
  models: boolean
  slashCommands: boolean
  forms: boolean
  mcpCard: boolean
  aside: boolean
  login: boolean
  playbooks: boolean
  backgroundTasks: boolean
  reload: boolean
}

export interface HeadlessCapabilities {
  json: boolean
  jsonSchema: boolean
  /** Proven to run with no tools at all. */
  noTools: boolean
  /** Leaves no session behind. */
  noTrace: boolean
}

export interface SessionCapabilities {
  import: boolean
  move: boolean
  /** Sent by an OS job with Apiary closed, only while it is open, or not at all. */
  schedule: 'always' | 'while-open' | 'never'
  /** One conversation can move between terminal and chat. Never both at once. */
  changeSurface: boolean
}

export interface AccountCapabilities {
  customConfigDir: boolean
  signInToken: boolean
  usageMeter: boolean
  /** Usage-limit resets can be read, so auto-continue works. */
  limitReset: boolean
}

/** `null` means the surface does not exist for this provider. */
export interface ProviderCapabilities {
  terminal: TerminalCapabilities | null
  chat: ChatCapabilities | null
  headless: HeadlessCapabilities | null
  sessions: SessionCapabilities
  accounts: AccountCapabilities
  /** Tool blocking, hooks and replay marks are proven: a proactive resident may run on it. */
  residents: boolean
}

export type ProviderReadiness = 'ready' | 'off' | 'not-found' | 'signed-out' | 'not-available'

export interface ProviderInfo {
  id: ProviderId
  enabled: boolean
  readiness: ProviderReadiness
  version: string | null
  /** The static table, narrowed by what the CLI reported. Only the model list is filled in at run time. */
  capabilities: ProviderCapabilities
  /** Models it offered last time; null until it has said. */
  models: readonly ChatModelInfo[] | null
}

export interface ProvidersState {
  defaultProvider: ProviderId
  providers: readonly ProviderInfo[]
}

/** Providers a person can switch on. The lead adds one in a commit of its own, once the wave that completes it has passed. */
export const RELEASED_PROVIDERS: readonly ProviderId[] = ['claude']
/** Who runs themes, pets, summaries and `/btw`; and who runs the residents. */
export const UTILITY_PROVIDER: ProviderId = 'claude'
export const ASSISTANT_PROVIDER: ProviderId = 'claude'

/** How a new session starts. A missing field means the person's default. */
export interface SessionStart {
  provider?: ProviderId
  surface?: 'terminal' | 'chat'
}
export const isSessionStart: Guard<SessionStart> = (v): v is SessionStart =>
  isRecord(v)
  && (v.provider === undefined || isProviderId(v.provider))
  && (v.surface === undefined || v.surface === 'terminal' || v.surface === 'chat')

export const HANDOVER_MAX_CHARS = 60_000

/** What the popup confirms. */
export interface ProviderSwitch {
  provider: ProviderId
  /** The text as the person left it; null starts the new session empty. */
  handover: string | null
  /** Whose name the popup showed as the receiver. Main refuses a switch without it. */
  agreedRecipient: ProviderId
  /** The old session was still working and the person chose to stop it. */
  stopOld: boolean
}
export const isProviderSwitch: Guard<ProviderSwitch> = (v): v is ProviderSwitch =>
  isRecord(v) && isProviderId(v.provider) && v.agreedRecipient === v.provider && typeof v.stopOld === 'boolean'
  && (v.handover === null || (typeof v.handover === 'string' && v.handover.length <= HANDOVER_MAX_CHARS))

/** Made on this machine at once, so the popup never opens empty. */
export interface HandoverDraft {
  from: SessionId
  text: string
  /** The latest messages of both sides, for "Add the recent conversation"; empty when there are none. */
  recent: string
  /** The old provider can be asked for a better note; null when it cannot, with the reason to show. */
  writer: ProviderId | null
  noWriterReason: HandoverFailure | null
}
export type HandoverFailure = 'unsupported' | 'off' | 'signed-out' | 'limit' | 'offline' | 'timeout' | 'cancelled' | 'failed'
/** The new session, and the note when it could not be delivered. */
export interface SwitchResult {
  session: NewSessionInfo
  unsentNote: string | null
  error: string | null
}
export type HandoverNote = { ok: true; text: string } | { ok: false; reason: HandoverFailure }

/** One limit of one provider, as its own command reports it. */
export interface UsageWindow {
  /** A model group, when limits differ by model. */
  group: string | null
  label: string
  usedPercent: number
  resetsAtMs: number | null
}
export interface ProviderUsage {
  windows: readonly UsageWindow[]
  fetchedAtMs: number
}

export interface ProviderText {
  /** In sentences and menus. */
  label: string
  /** On a badge; no vendor logo. */
  badge: string
  /** Who receives what is typed to it. */
  recipient: string
}
export const PROVIDER_TEXT: Record<ProviderId, ProviderText> = {
  claude: { label: 'Claude', badge: 'CC', recipient: 'Anthropic' },
  antigravity: { label: 'Antigravity', badge: 'AG', recipient: 'Google' },
  codex: { label: 'Codex', badge: 'CX', recipient: 'OpenAI' },
}

const NO_ACCOUNTS: AccountCapabilities = { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false }

export const PROVIDER_CAPABILITIES: Record<ProviderId, ProviderCapabilities> = {
  claude: {
    terminal: { fork: true, rename: true, playbooks: true, suspendGuard: true, state: 'screen' },
    chat: {
      fork: true, steer: true, sendNow: true, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'], models: true, slashCommands: true, forms: true,
      mcpCard: true, aside: true, login: true, playbooks: true, backgroundTasks: true, reload: true,
    },
    headless: { json: true, jsonSchema: true, noTools: true, noTrace: true },
    sessions: { import: true, move: true, schedule: 'always', changeSurface: true },
    accounts: { customConfigDir: true, signInToken: true, usageMeter: true, limitReset: true },
    residents: true,
  },
  antigravity: {
    terminal: { fork: false, rename: false, playbooks: false, suspendGuard: false, state: 'screen' },
    chat: {
      fork: false, steer: true, sendNow: false, permissionModes: ['auto', 'manual', 'acceptEdits', 'plan'],
      efforts: ['low', 'medium', 'high', 'xhigh'], models: true, slashCommands: true, forms: true,
      mcpCard: false, aside: false, login: false, playbooks: false, backgroundTasks: false, reload: true,
    },
    headless: { json: true, jsonSchema: true, noTools: false, noTrace: false },
    sessions: { import: true, move: false, schedule: 'while-open', changeSurface: true },
    accounts: { ...NO_ACCOUNTS, usageMeter: true },
    residents: false,
  },
  codex: {
    terminal: null,
    chat: null,
    headless: null,
    sessions: { import: false, move: false, schedule: 'never', changeSurface: false },
    accounts: NO_ACCOUNTS,
    residents: false,
  },
}
```

The owner's named flags map to this table:

| Name in the brief | Where it is | Claude | Antigravity | Codex |
| --- | --- | --- | --- | --- |
| `supportsUsageMeter` | `accounts.usageMeter` | yes | yes, from `agy usage --json` | no; documented for later |
| `supportsSessionImport` | `sessions.import` | yes | yes | no |
| `supportsHeadlessJson` | `headless?.json` | yes | yes, unused at first | no |
| `supportsCustomConfigDir` | `accounts.customConfigDir` | yes | no: its data folder can be moved, but the sign-in stays shared | no; `CODEX_HOME` is documented |

### 4.2 Normalised chat events (shared)

```ts
// file: src/shared/domain/chatEvents.ts
import type { ChatCommand, ChatEffort, ChatElicitation, ChatModelInfo, ChatPermissionMode, ChatPermissionRequest, ChatState, QueuedMessage } from './chat'
import type { TranscriptMessage } from './transcript'

export type ChatStopReason = 'done' | 'interrupted' | 'denied' | 'quota' | 'length' | 'refused' | 'failed'

/** What a non-Claude engine says happened. Every `at` is epoch ms, so the fold stays pure. */
export type NormalizedChatEvent =
  | { type: 'ready' }
  | { type: 'options'; model?: string | null; models?: readonly ChatModelInfo[]; effort?: ChatEffort | null; permissionMode?: ChatPermissionMode }
  | { type: 'commands'; commands: readonly ChatCommand[] }
  | { type: 'queued'; message: QueuedMessage }
  | { type: 'taken'; queuedId: string }
  | { type: 'turn-started'; at: number }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; at: number }
  /** A whole message: added, or put in place of the live one with the same uuid. */
  | { type: 'message'; message: TranscriptMessage }
  | { type: 'permission-asked'; request: ChatPermissionRequest }
  | { type: 'permission-closed'; requestId: string }
  | { type: 'form-asked'; form: ChatElicitation }
  | { type: 'form-closed'; requestId: string }
  | { type: 'context'; used: number; window: number }
  | { type: 'turn-ended'; at: number; reason: ChatStopReason; error: string | null }
  /** Nothing heard since then, with no tool running and no card open; null once something is heard. */
  | { type: 'quiet'; since: number | null }
  | { type: 'exited'; error: string | null }

/** Returns the same object when nothing changed. `seq` stays the engine's to raise, as in `ChatSession`. */
export type FoldChatEvent = (state: ChatState, event: NormalizedChatEvent) => ChatState
```

How each event changes today's `ChatState` (fields not named stay as they are):

| Event | Change |
| --- | --- |
| `ready` | `status` `starting` → `idle` |
| `options` | Sets only the fields present |
| `commands` | `commands` |
| `queued`, `taken` | Adds to or removes from `queued` |
| `turn-started` | `status: 'busy'`, `turnStartedAt: at`, `error: null`, `ended: null`, `promptSuggestion: null` |
| `quiet` | `quietSince` |
| `text-delta` | Appends to `streaming.text`; `thinking: false` |
| `thinking-delta` | `streaming.thinking: true`; `thinkingSince` keeps its first value; `thinkingTokens: null` |
| `message` | Replaces by `uuid` or appends to `live`; an assistant message clears `streaming` |
| `permission-asked`, `permission-closed` | `permissions`, by `requestId` |
| `form-asked`, `form-closed` | `elicitations`, by `requestId` |
| `context` | `contextUsed`, `contextWindow` |
| `turn-ended` | `status: 'idle'`, `streaming: null`, `turnStartedAt: null`, `permissions: []`, `elicitations: []`, `lastTurn` from the start time, `quietSince: null`, `ended: { reason, error }` |
| `exited` | `status: 'exited'`, `error`, and everything open is closed as in `turn-ended` |

`ChatState` gains `provider: ProviderId`, `quietSince: number | null` and `ended: { reason: ChatStopReason; error:
string | null } | null`. `emptyChatState(sessionId, provider = 'claude')` sets them. Claude's engine leaves the last two
`null`. Unless the reason is `done`, the chat shows one line under the turn: "Antigravity stopped because you denied the
command", "The usage limit is reached", "The answer was cut off at its length limit". Thinking **text** goes in a
`thinking` block of the finished message, as for Claude.

### 4.3 The adapter and its parts (main)

```ts
// file: src/main/providers/types.ts
import type { ChatDecision, ChatEffort, ChatElicitationAnswer, ChatModel, ChatPermissionMode, ChatState } from '@shared/domain/chat'
import type { AccountId, ProviderId, PtyId, SessionId } from '@shared/domain/ids'
import type { McpAnswer, McpRequest } from '@shared/domain/mcp'
import type { HandoverFailure, ProviderCapabilities, ProviderInfo, ProviderUsage } from '@shared/domain/provider'
import type { PtySessionInfo } from '@shared/domain/pty'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { ScreenProfile } from '@shared/screenProfiles'
import type { LaunchAccounts } from '../accounts/accountService'
import type { ClaudeOneShot } from '../claude/claudeOneShot'
import type { LoginShellCommand } from '../exec/loginShell'
import type { LaunchExtra, LaunchPolicy } from '../pty/resumeCommand'
import type { SessionSource } from '../sources/sessionSource'

export type TerminalIntent =
  | { kind: 'new' }
  | { kind: 'resume'; sessionId: SessionId }
  | { kind: 'fork'; sessionId: SessionId }

export interface TerminalRequest {
  intent: TerminalIntent
  cwd: string
  /** A Claude account; null for a provider without accounts. */
  account: AccountId | null
  /** Restrictions the session must run under. A provider that cannot enforce them throws. */
  policy: LaunchPolicy | null
  /** What the caller's `playbooks.prepare` gave; null when the provider has no playbooks. */
  extra: LaunchExtra | null
}

/** What `PtyManager.spawn` gets on top of the id, folder and size. */
export interface TerminalLaunch {
  command: LoginShellCommand
  env: Record<string, string>
}

export interface ProviderLaunch {
  terminal(request: TerminalRequest): TerminalLaunch
  /** The session this terminal is on now; null while it is not known. */
  sessionOf(pty: { ptyId: PtyId; pid: number; account: AccountId | null }): PtySessionInfo | null
  /** A program Apiary did not start has it open, as far as that can be seen. */
  heldElsewhere(sessionId: SessionId): Promise<boolean>
}

export interface ChatOptions {
  model?: ChatModel
  permissionMode?: ChatPermissionMode
  effort?: ChatEffort
}

/** Today's public surface of `ChatSession`, which implements it unchanged. */
export interface ChatEngine {
  readonly sessionId: SessionId
  readonly current: ChatState
  readonly running: boolean
  readonly pid: number | null
  send(text: string): void
  sendNow(queuedId: string): void
  interrupt(): void
  respond(requestId: string, decision: ChatDecision): void
  answerElicitation(requestId: string, answer: ChatElicitationAnswer): void
  setPermissionMode(mode: ChatPermissionMode): void
  setModel(model: ChatModel): void
  setEffort(effort: ChatEffort): void
  stopTask(taskId: string): Promise<void>
  mcp(request: McpRequest): Promise<McpAnswer>
  stop(): Promise<void>
}

export interface ChatSink {
  changed(state: ChatState): void
  /** The chat went on in another session (`/clear`). */
  moved(from: SessionId, to: SessionId): void
}

export interface ChatRequest {
  sessionId: SessionId
  /** The session does not exist yet and gets this id. */
  fresh: boolean
  forkOf: SessionId | null
  cwd: string
  account: AccountId | null
  policy: LaunchPolicy | null
  extra: LaunchExtra | null
  options: ChatOptions
}

export interface ProviderChat {
  /** Synchronous, as today: the chat is registered before anything else can see the session as free. */
  open(request: ChatRequest, sink: ChatSink): ChatEngine
  /** For a provider that picks its own ids: resolves with the id, before the first turn. Null: `open` with `fresh`. */
  create: ((request: Omit<ChatRequest, 'sessionId' | 'fresh' | 'forkOf'>, sink: ChatSink) => Promise<ChatEngine>) | null
}

export interface ListedConversation {
  sessionId: SessionId
  cwd: string
  title: string | null
  updatedAtMs: number
}

/** What a provider with its own store of conversations can tell. `ConversationSync` is the only caller. */
export interface ProviderConversations {
  list(): Promise<ListedConversation[]>
  /** The whole conversation, oldest first; a message whose time is not known has `timestampMs: null`. */
  load(sessionId: SessionId, cwd: string): Promise<TranscriptMessage[]>
}

/** Runs a prompt with no tools and leaves no session. Only a provider with `noTools` and `noTrace` has one. */
export type OneShot = Pick<ClaudeOneShot, 'busy' | 'cancel' | 'run'>

/** Asks the provider to sum up one of its own sessions, leaving that session as it was. */
export interface HandoverWriter {
  /** Rejects with `HandoverError`. */
  write(sessionId: SessionId, signal: AbortSignal): Promise<string>
}
export class HandoverError extends Error {
  constructor(readonly reason: HandoverFailure) { super(`no handover note: ${reason}`) }
}

export interface ProviderAdapter {
  readonly id: ProviderId
  readonly capabilities: ProviderCapabilities
  readonly source: SessionSource | null
  readonly screen: ScreenProfile
  readonly launch: ProviderLaunch | null
  readonly chat: ProviderChat | null
  /** Null for Claude, whose files are read directly. */
  readonly conversations: ProviderConversations | null
  readonly accounts: LaunchAccounts | null
  /** A fresh runner on each call: one run at a time per runner. */
  readonly oneShot: (() => OneShot) | null
  /** Null: the popup keeps Apiary's own draft. */
  readonly handover: HandoverWriter | null
  /** The limits its official command reports; null when it has none Apiary may use. Claude keeps its own plugin. */
  readonly usage: (() => Promise<ProviderUsage>) | null
  /** Finds the program and its version. Starts no session and spends nothing. */
  probe(): Promise<Pick<ProviderInfo, 'readiness' | 'version'>>
}
```

`launch` and `chat` are `null` for Claude only during Wave 1. Stream A fills them and
removes the old path in the same change. A login terminal stays a direct call in `TerminalService`: it runs in the home
folder with no playbooks, and only Claude has one. The usage-limit callback is given to Claude's chat part when it is
built, and `ChatManager` keeps what each chat was launched with, as today.

```ts
// file: src/shared/screenProfiles.ts
import { explainActivity, type ActivityRule, type ActivityStatus } from './activity'
import type { ProviderId } from './domain/ids'
import { readTerminalNotice } from './terminalNotice'
import { readTerminalPrompt } from './terminalPrompt'

export interface ScreenReading { status: ActivityStatus; rule: ActivityRule; line: number | null }

export interface ScreenProfile {
  explain(screen: string, lastOutputAtMs: number, now: number, alive: boolean): ScreenReading
  question: typeof readTerminalPrompt
  notice: typeof readTerminalNotice
}

const claude: ScreenProfile = { explain: explainActivity, question: readTerminalPrompt, notice: readTerminalNotice }

/** Knows only "printing now" or "quiet": a blank screen has no Claude marks to match. */
const outputOnly: ScreenProfile = {
  explain: (_screen, lastOutputAtMs, now, alive) => explainActivity('', lastOutputAtMs, now, alive),
  question: () => null,
  notice: () => null,
}

/** Stream B2 gives Antigravity its own profile, in `shared/antigravityScreen.ts`. */
export const SCREEN_PROFILES: Record<ProviderId, ScreenProfile> = {
  claude,
  antigravity: outputOnly,
  codex: outputOnly,
}
```

### 4.4 Sources, journal and the session record (main)

```ts
// file: src/main/sources/sessionSource.ts
import type { ProviderId } from '@shared/domain/ids'
import type { SessionMeta } from '@shared/types'
import type { ScanOptions } from '../scanner/sessionScanner'

/** `SessionMeta` gains this in Wave 1; the source stamps it, never the file. */
export type ProvidedMeta = SessionMeta & { provider: ProviderId }

export interface SessionSource {
  readonly id: ProviderId
  /** Watched one level deep for `<uuid>.jsonl`. */
  readonly watchDir: string
  scan(opts?: ScanOptions): Promise<ProvidedMeta[]>
  /** One changed file; null when it is not a session of this source. */
  readMeta(path: string): Promise<ProvidedMeta | null>
  owns(path: string): boolean
  transcriptPathFor(cwd: string, sessionId: string): string
}
```

```ts
// file: src/main/providers/journal/types.ts
import type { SessionId } from '@shared/domain/ids'
import type { TranscriptMessage } from '@shared/domain/transcript'

export interface JournalHead {
  sessionId: SessionId
  cwd: string
  title: string | null
  startedAtMs: number
}

/** The one writer of a non-Claude conversation file. Text goes to disk, never to the log. */
export interface SessionJournal {
  /** Creates the file if it is not there; its first line makes the session listable. */
  create(head: JournalHead): Promise<void>
  /** Cuts a half-written last line first, and writes the title again so a long file keeps it. */
  append(sessionId: SessionId, messages: readonly TranscriptMessage[]): Promise<void>
  setTitle(sessionId: SessionId, title: string): Promise<void>
  /** Brings a full replay into the file; `kept` when the replay lacks something the file holds, which then all stays. */
  reconcile(sessionId: SessionId, replay: readonly TranscriptMessage[], updatedAtMs: number): Promise<'same' | 'appended' | 'rewritten' | 'kept'>
  /** Keeps the session listed and removes its text. */
  trim(sessionId: SessionId): Promise<void>
}

/** What Apiary remembers of a session its provider forgets (table `session_engine`). */
export interface EngineState {
  /** The journal lacks messages: head only, trimmed, a turn that never finished, or used in a terminal since. */
  needsLoad: boolean
  model: string | null
  effort: string | null
  permissionMode: string | null
}
```

The brief's `SessionRecord` is today's `StoredSession` with two more fields, `provider: ProviderId` and
`continuedFrom: SessionId | null` (set when it began as a provider switch). No second type ships.

`ConversationSync` (`main/providers/conversationSync.ts`) joins a provider's conversations to journals and rows. It does
nothing for Claude.

| Method | Called by | Does |
| --- | --- | --- |
| `discover()` | The import dialog's handler, the import timer in `main/index.ts` | Lists each switched-on provider and adds a head-only journal for each unknown id. Loads no text |
| `ensureText(id)` | The transcript handler when a session is opened; explicit import | Loads into the journal when `needsLoad` is set and **no live surface holds the conversation**: no chat, no chat being opened, no terminal, no unmatched terminal it may belong to. An open chat fills its own journal. One load per session at a time |
| `terminalStarting(ptyId, cwd)` | `TerminalService`, before a new terminal's process starts | Notes the time and which conversations of that folder Apiary knows |
| `requireFree(id)` | Every opening of a chat or terminal on an existing session | Runs `settle` for unmatched terminals of that folder, then throws if one may still hold the conversation. Stops a running load first |
| `settle(ptyId)` | `ActiveTabsService`, after a new terminal's first turn and when it ends | Finds the terminal's conversation by the rule in 6.2 and creates its journal and row |
| `markUsedInTerminal(id)` | `TerminalService`, when a terminal starts on a known session | Sets `needsLoad` |

### 4.5 The registry

```ts
// file: src/main/providers/registry.ts
import { PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import { PROVIDER_TEXT, type ProviderInfo, type ProvidersState, type SessionStart } from '@shared/domain/provider'
import type { ProviderSettings } from '@shared/settings/providers'
import type { ProviderAdapter } from './types'

export type ProviderReport = Partial<Pick<ProviderInfo, 'readiness' | 'version' | 'capabilities' | 'models'>>

export interface ProviderRegistryDeps {
  adapters: Record<ProviderId, ProviderAdapter>
  settings: () => ProviderSettings
  /** `RELEASED_PROVIDERS`, or every provider in a development or test run that asks for them. */
  selectable: ReadonlySet<ProviderId>
  /** The stored session's provider; null when the store does not know it. */
  providerOf: (sessionId: SessionId) => ProviderId | null
  /** Broadcasts `providersChanged`. */
  changed: (state: ProvidersState) => void
}

/** The only way the rest of main reaches a provider, and the one holder of what is known about each. */
export class ProviderRegistry {
  private readonly reports = new Map<ProviderId, ProviderReport>()
  constructor(private readonly deps: ProviderRegistryDeps) {}

  get(id: ProviderId): ProviderAdapter { return this.deps.adapters[id] }

  /** Every adapter, switched on or not: a provider's sessions stay listed when it is off. */
  all(): ProviderAdapter[] { return PROVIDER_IDS.map((id) => this.deps.adapters[id]) }

  isEnabled(id: ProviderId): boolean {
    return id === 'claude' || (this.deps.selectable.has(id) && this.deps.settings().providers[id].enabled)
  }

  /** `known` is what the tab or pty was opened with. Only a session nobody knows is a new Claude one. */
  ofSession(sessionId: SessionId, known: ProviderId | null = null): ProviderAdapter {
    return this.get(known ?? this.deps.providerOf(sessionId) ?? 'claude')
  }

  forStart(start: SessionStart = {}): ProviderAdapter {
    const id = start.provider ?? this.deps.settings().defaultProvider
    this.requireEnabled(id)
    return this.get(id)
  }

  requireEnabled(id: ProviderId): void {
    if (!this.isEnabled(id)) throw new Error(`${PROVIDER_TEXT[id].label} is switched off in Settings → Providers`)
  }

  /** A probe or an engine says what it saw, `signed-out` for one. */
  report(id: ProviderId, seen: ProviderReport): void {
    this.reports.set(id, { ...this.reports.get(id), ...seen })
    this.deps.changed(this.state())
  }

  state(): ProvidersState {
    return { defaultProvider: this.deps.settings().defaultProvider, providers: PROVIDER_IDS.map((id) => this.info(id)) }
  }

  private info(id: ProviderId): ProviderInfo {
    const seen = this.reports.get(id)
    const enabled = this.isEnabled(id)
    const readiness = !this.deps.selectable.has(id) ? 'not-available' : enabled ? seen?.readiness ?? 'ready' : 'off'
    return { id, enabled, readiness, version: seen?.version ?? null, capabilities: seen?.capabilities ?? this.get(id).capabilities, models: seen?.models ?? null }
  }
}
```

### 4.6 Settings (shared)

```ts
// file: src/shared/settings/providers.ts
import { isRecord } from '../guards'
import { isChatModel, type ChatModel } from '../domain/chat'
import type { ProviderId } from '../domain/ids'
import type { Guard } from '../ipc/guards'

export interface ProviderPrefs {
  enabled: boolean
  /** Always null for Claude, whose path is `claudeBin`. */
  binary: string | null
  defaultModel: ChatModel | null
}
export type ProviderPrefsMap = Record<ProviderId, ProviderPrefs>

export interface ProviderSettings {
  claudeBin: string | null
  providers: ProviderPrefsMap
  defaultProvider: ProviderId
}

export const DEFAULT_PROVIDER_PREFS: ProviderPrefsMap = {
  claude: { enabled: true, binary: null, defaultModel: null },
  antigravity: { enabled: false, binary: null, defaultModel: null },
  codex: { enabled: false, binary: null, defaultModel: null },
}

/** Loose on purpose: `cleanProviderPrefs` repairs, so one bad entry never drops the rest. */
export const isProviderPrefsMap: Guard<ProviderPrefsMap> = (v): v is ProviderPrefsMap => isRecord(v)

export function cleanProviderPrefs(raw: unknown, isAbsolutePath: (path: string) => boolean): ProviderPrefsMap {
  const clean = (id: ProviderId): ProviderPrefs => {
    const def = DEFAULT_PROVIDER_PREFS[id]
    const entry: unknown = isRecord(raw) ? raw[id] : undefined
    if (!isRecord(entry)) return def
    const { enabled, binary, defaultModel } = entry
    const path = typeof binary === 'string' && binary.length <= 4096 && isAbsolutePath(binary) ? binary : null
    return {
      enabled: id === 'claude' || enabled === true,
      binary: id === 'claude' ? null : path,
      defaultModel: isChatModel(defaultModel) ? defaultModel : null,
    }
  }
  return { claude: clean('claude'), antigravity: clean('antigravity'), codex: clean('codex') }
}
```

Two entries join `SETTINGS` in `src/shared/settings/schema.ts`, both `machine` and both in `INSTANT_SETTINGS`, so Check
in Settings looks at the path just typed: `providers` and `defaultProvider`. If the default provider is switched off,
the saved value falls back to `claude` in `settingsService.applyPayload`. A provider that is not released reads as off,
whatever the file says.

### 4.7 IPC additions

Wave 1 step 1 splits the contract into files by area. This one is new:

```ts
// file: src/shared/ipc/contract/providers.ts
import { isProviderId, type ProviderId, type SessionId } from '../../domain/ids'
import { isProviderSwitch, type HandoverDraft, type HandoverNote, type ProviderSwitch, type ProvidersState, type SwitchResult } from '../../domain/provider'
import { sessionIdArg } from '../argGuards'
import { event, invoke } from '../define'
import { tuple } from '../guards'

export const PROVIDERS_IPC = {
  providersState: invoke<[], ProvidersState>('apiary:providers-state', tuple()),
  /** Looks for the program again; what Settings shows after a path is typed. */
  providersProbe: invoke<[provider: ProviderId], ProvidersState>('apiary:providers-probe', tuple(isProviderId)),
  providersChanged: event<[state: ProvidersState]>('apiary:providers-changed'),
  /** A draft made on this machine from the session's last messages. No model is asked. */
  sessionHandover: invoke<[sessionId: SessionId], HandoverDraft>('apiary:session-handover', tuple(sessionIdArg)),
  /** The old provider's own note. A failure is an answer, not an error: the draft stays. */
  sessionHandoverNote: invoke<[sessionId: SessionId], HandoverNote>('apiary:session-handover-note', tuple(sessionIdArg)),
  /** The popup closed or was confirmed: stop writing. */
  sessionHandoverCancel: invoke<[sessionId: SessionId], void>('apiary:session-handover-cancel', tuple(sessionIdArg)),
  /** Starts the linked session; the old one is left as it is. A second call for it while one runs is refused. */
  sessionSwitchProvider: invoke<[sessionId: SessionId, to: ProviderSwitch], SwitchResult>(
    'apiary:session-switch-provider', tuple(sessionIdArg, isProviderSwitch),
  ),
} as const
```

Changes to existing channels, each with one optional last argument `start?: SessionStart` guarded by
`opt(isSessionStart)`: `newSessionInProject`, `newSessionInPickedFolder`, `newSessionInBrowsedFolder`,
`newSessionInWorktree`, `worktreeCreate`. Main fills in the default, so older call sites keep working.

`NewSessionInfo` gains `provider: ProviderId` and `sessionId: SessionId | null`. A non-null id means the session row
exists already, so the window opens its tab at once and skips the pending `new:` steps. `SessionNode`,
`DiscoveredSession` and `ActiveTabPayload` gain `provider`; `SessionNode` also gains `continuedFrom: SessionId | null`.
`ResumeConflict` is unchanged. No path crosses IPC: the program path goes only through settings, as `claudeBin` does.

`StatusBarItem` gains two optional fields: `provider?: ProviderId`, which says whose meter it is, and `short?: string`,
the text for a narrow bar.

All seven channels are `remote` in `src/main/remote/scopes.ts`: a remote window shows the work machine's providers.
Remote windows already require the same version on both sides.

### 4.8 Privacy (shared)

Claude reading another provider's conversations sends their text to Anthropic. That is one new entry in
`PRIVACY_FEATURES`, `helpersReadAntigravity`, granted and withdrawn like every other. The existing consents, their
stored form and the grant channel do not change.

```ts
// file: src/shared/domain/privacy.ts (added)
import type { ProviderId } from './ids'

/** The consent Claude helpers need before they read a provider's sessions; null: they never may. */
export const HELPERS_READ_CONSENT: Record<Exclude<ProviderId, 'claude'>, PrivacyFeature | null> = {
  antigravity: 'helpersReadAntigravity',
  codex: null,
}
```

Its disclosure reads: *Claude helpers reading Antigravity chats*; recipient *Anthropic*; sends *the text and titles of
your Antigravity sessions*; when *you ask Regent about them, when a resident checks on its own, and in background
summaries*.

- **Ask once, off until agreed.** It covers a direct request to Regent, residents' own checks, proactive work and
  summaries alike. The first time Regent meets a withheld session, it says so and links to Settings → Privacy.
- One function decides, `helpersMayRead(provider)` in `main/providers/helperAccess.ts`: always for Claude; otherwise the
  provider is switched on and `gate.allows('helpersReadAntigravity')` holds, written out because a guard looks for that text. With strict mode off, no consent is needed, as for every feature,
  but the provider must still be on.
- Without it, residents do not see those sessions at all, titles included: lists end with "3 Antigravity sessions are
  not shown". They cannot start or message one either.
- **Asked at the moment of reading.** Every path that gives a helper a session's text or title asks `helpersMayRead`
  just before it does, never only when a watch or a queue began. The paths: the residents' tools and tab list; Slack
  desk notes (turn ends, prompts, stops); memory notes; notes about messages not received; proactive signals, on arrival
  and again before a wake; digests; the history scan. A withheld session's event is dropped, and a note that must name
  it says "a session not shown to you".
- Pets take only Claude sessions' titles and actions, whatever was agreed.
- Withdrawing it ends Regent's watches on those sessions and removes digests already made of them.
- Talking to Antigravity yourself needs no entry, as with Claude. The switch says "What you type to it goes to Google".
- **Handover.** One provider's conversation goes to another only through the switch popup, which shows the whole text
  and "Sent to Google when you continue". Confirming is the consent, each time, in strict mode too (D19). No resident,
  schedule or background job can call it: an architecture test lists its only caller.
- `agy usage --json` sends nothing of the person's. Switching the provider on says that Apiary runs it every few
  minutes.

## 5. Data

### 5.1 Database

`src/main/store/sessionStore.ts`, second entry of `MIGRATIONS` (`user_version` 1 → 2):

```sql
-- Run only when PRAGMA table_info(session) has no `provider`, as step 1 does for its columns.
ALTER TABLE session ADD COLUMN provider TEXT NOT NULL DEFAULT 'claude';
```

`src/main/store/schema.ts` gains two tables. They have no foreign key for the reason `session_account` has none: a row
can be written before the new session's file is scanned.

```sql
CREATE TABLE IF NOT EXISTS session_link (
  session_id      TEXT PRIMARY KEY,
  from_session_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS session_engine (
  session_id      TEXT PRIMARY KEY,
  needs_load      INTEGER NOT NULL DEFAULT 1,
  model           TEXT,
  effort          TEXT,
  permission_mode TEXT
);
```

`session_engine` holds rows for non-Claude sessions only. agy forgets model, effort and mode when its process ends, so
Apiary keeps them here and sends them again.

The `provider` column is **not** added to `SCHEMA`: a fresh database runs step 2 as well. Statements that change:

```sql
-- Upsert: one provider can never take over another's row.
ON CONFLICT(session_id) DO UPDATE SET … WHERE session.provider = excluded.provider;
-- fileStamps(provider)
SELECT file_path, file_size, file_mtime_ms FROM session WHERE provider = ?;
-- removeMissing(provider, existingPaths); a removed row also loses its session_link and session_engine rows
SELECT session_id, file_path, custom_title, note FROM session WHERE provider = ?;
```

A provider value this build does not know is read as "unknown provider": the row is listed but cannot be started. It is
never turned into Claude.

**Downgrade.** An older Apiary runs no migration on version 2. Its `SELECT *` ignores the column and its inserts get the
default. Its full scan keeps rows whose file still exists, so journalled sessions stay. They look like Claude sessions
there: reading works, and resuming fails with Claude's own "not found" message. Nothing is lost, and the newer Apiary
shows them correctly again. The release note says so.

### 5.2 Settings

No version bump (D8). A file without the new keys gets the defaults. An older Apiary keeps keys it does not know,
because its load and merge both spread the stored object. If a later change does need version 5, first gate each step by
`from` (`from < 4 ? migrateToV4(…) : …`), because `migrateToV4` runs for every older file today.

### 5.3 The journal

One file per non-Claude session: `<userData>/journals/<provider>/<folder slug>/<session id>.jsonl`.

- It uses a strict subset of the entry shapes `decodeEntry` reads: `user` and `assistant` entries with `uuid`,
  `timestamp`, `cwd` and `text`, `thinking`, `tool_use`, `tool_result` blocks, and `ai-title`. No sidechain, meta or
  system entries.
- Because of that, the scanner, watcher, search index, transcript reader, digester and last-answer reader work on it as
  they are.
- Append-only in normal use. `reconcile` rewrites through a temporary file and a rename only when an earlier part
  differs. Then the search index of that session is cleared and windows reload it.
- Nothing is dropped because agy lacks it: when a replay misses something the journal holds, all of it stays, what is new
  in the replay is added after it, and the chat says that agy has no record of the last messages.
- It compares role, text and tool-call ids, and ignores thinking, which a replay may leave out. Replays carry **no
  times**: known messages keep theirs, new ones get the conversation's `updatedAt`, so an import never jumps to today.
- It is written when an item is finished, not per token. A turn sets `needsLoad` when it starts and clears it when it
  ends, so a crash loses at most that turn on disk and the next open fills it in.
- Before the first append, a half-written last line is cut off. Otherwise the message after it would be lost too.
- The title is written again each turn: the scanner reads it from the end of the file only.
- No provider ever reads it and it is never offered as a transcript to resume. It is Apiary's record of what was on
  screen, so "never convert transcripts" holds.
- It is a second copy of personal text, so it has rules. File mode 0600; a row in `docs/environment.md`; a place in the
  export, whose README then says that these copies are included.
- `trim` cuts a journal to its head line, clears its search index and sets `needsLoad`. The session stays listed and its
  text comes back from agy when opened. Three things trim: the new erase item (`providerJournals`, which skips open
  chats and says so), removing a session in Apiary, and the retention sweep for journals not used within
  `dataRetentionDays`.

Two alternatives were rejected. Reading agy's SQLite files depends on an undocumented format. A decoder per provider
would touch the scanner, reader, search, digests and schedule code, two of them at the size limit.

## 6. Adapter designs

### 6.1 Claude

A move, not a change. `main/providers/claude/claudeAdapter.ts` collects parts that exist:

| Part | Comes from |
| --- | --- |
| `source` | `ClaudeProjectsSource` |
| `launch.terminal` | The builders in `pty/resumeCommand.ts` and `accounts.launchEnv`. `playbooks.prepare` stays in `TerminalService` and `ChatService`, whose answer arrives as `extra` |
| `launch.sessionOf` | The pid-file reader behind `ClaudeSessionTracker` |
| `chat.open` | `new ChatSession(…)` with `buildChatCommand`, still synchronous; `create` is `null`, since Claude takes the id Apiary picks |
| `screen` | `SCREEN_PROFILES.claude` |
| `accounts` | `AccountService` |
| `oneShot` | `() => new ClaudeOneShot(…)` |
| `handover` | A one-shot like `/btw`: resumes the session as a fork, no tools, writes nothing back (`chat/aside.ts`) |
| `usage` | `null`: the existing usage plugin and its consent stay as they are |

The chat part lives in `main/chat/claudeChat.ts` and is passed in, because `providers/` must not import `chat/`. The
command lines must be byte-for-byte the same: `tests/unit/resumeCommand.test.ts` stays unedited. So does the playbooks
guard: a function that calls a builder takes its request apart as `{ extra, ...rest }`, the form the guard accepts.

### 6.2 Antigravity

**Evidence.** *Seen* means observed with the real `agy` 1.6.3 on a Mac; the samples of those runs become the fake's
fixtures. *Docs* means Google's documentation only. *Open* items are in [antigravity.md](multi-provider/antigravity.md).

| Fact | Status | What Apiary does |
| --- | --- | --- |
| ACP v1 on stdio, with load, resume, list, fork, close. No `delete`, `set_title` or `auth/status` | Seen | Titles and removal are Apiary's own |
| Ids are UUIDs that agy picks | Seen | `chat.create` |
| `session/list` works with nothing open and gives folder, title, time. It leaves out sessions with no prompt | Seen | Import. A session without a prompt that agy forgets starts afresh |
| `load` replays whole messages and finished tool calls, with no times | Seen | `reconcile` (5.3) |
| `load` and `resume` in a new process reset model, effort and mode | Seen | Sent again before the first prompt |
| Unknown id: `-32002` on load and prompt, `-32603` on resume | Seen | Only load is used (D22) |
| Two programs on one conversation: no lock, no error, one turn lost | Seen | One live surface (below) |
| ACP offers Allow once and Deny only. Deny ends the turn at once with no text | Seen | No "Always allow"; the chat says why it stopped |
| A second prompt mid-turn settles the first one while the turn goes on | Seen | The turn ends when the **last** open prompt settles |
| Questions arrive as a form: `oneOf` choices and an "Other" text field each | Seen | The question card |
| Google at capacity (503): silence for up to 197 s, no update, agy retries | Seen | "Has not answered for N s" |
| ACP ignores `--settings`; the terminal and `-p` obey it | Seen | Not passed to ACP |
| A new terminal starts in agy's auto mode | Seen | Settings says so (answer 4) |
| `agy usage --json`: limits under `command.data.groups[].buckets[]`, 4.6 s, no tokens | Seen | The meter |
| Usage when signed out or on an API key; `-32000` for a missing sign-in | Open | "unavailable" and "signed out" until known |

**Finding it.** `providers.antigravity.binary`, else `agy` from the login shell. `probe` runs `agy --version` only.

**Terminal.** `agy` for a new session and `agy --conversation <id>` for an existing one, in the `{ bin, flags }` form,
so nothing is parsed by a shell. No `--settings`: the person's own apply. A test asserts that no `CLAUDE_*` or
`ANTHROPIC_*` value that Apiary holds reaches it. Its state is read off the drawn screen, as for Claude:

| State | Mark in the last lines |
| --- | --- |
| Waiting | `Requesting permission for:` together with a `> 1.` choice and the `↑/↓ Navigate` footer |
| Running | A spinner character followed by `Generating...` or `Running command...` |
| Idle | Neither, and the output is quiet |

**Which conversation a new terminal is on.** agy does not say. After the terminal's first turn, and when it ends, Apiary
asks `session/list`. A candidate is a conversation of the same folder that was unknown to Apiary **when the terminal
started**, was updated since, was not made by an Apiary chat and is not matched to another tab. An import in between
changes nothing. If exactly one fits, the tab gets its session, journal and row. If several fit, the tab stays without
one. A `/resume` typed inside the terminal is not followed.

While that terminal runs unmatched, opening a candidate is refused: "This conversation may be open in the Antigravity
terminal in this folder. Close that terminal first." Its text is not loaded either.

**One live surface.** Opening the chat ends that conversation's terminal first, and the reverse, after the same question
as for Claude. An `agy` Apiary did not start is noticed only when its command line names the conversation; then opening
is refused with "This conversation is open in another agy. Close it there first." Otherwise it cannot be seen. Opening a
conversation that came from outside therefore shows one line: "Apiary cannot tell whether this is still open elsewhere.
Using it in two places at once loses messages."

**Chat.** One `agy acp` per chat, started through the login shell and `ProcessIsolation`:

1. `initialize` with `protocolVersion: 1` and form elicitation; no `fs`, no `terminal`. Repeated snake_case keys in the
   answer are ignored.
2. New: `session/new` with `cwd` and an empty `mcpServers`. Existing: `session/load`, then `reconcile`.
3. Model and effort through `session/set_config_option` (`model`, `thought_level`), mode through `session/set_mode`: the
   stored values for an existing chat; for a new one the default model and Manual. Prompts wait until these are
   answered.
4. `session/prompt` per message, also mid-turn. Its answer is `turn-ended` only when no other prompt is open.
5. Stop sends `session/cancel` and answers an open card as `cancelled`. If no result comes in 5 s, the process is ended
   and the chat opened again.
6. `-32002` on load with an empty journal starts afresh. With text in the journal, the chat says that agy no longer has
   this conversation and offers "Continue in a new session".
7. Request ids from agy are strings and Apiary's are numbers. The two are kept apart.

**Silence.** While a turn runs with no tool in progress and no card open, 20 s without an update emits `quiet`. The chat
shows "Antigravity has not answered for 45 s. Google may be busy; agy keeps trying." with Stop, counting up until
something arrives. agy's own log names the cause, but it is not a documented interface, so it is not read.

Modes: Manual ↔ `default`, Edit automatically ↔ `accept-edits`, Auto ↔ `auto`, Plan ↔ `plan`. In Manual, reading a file
in the folder is not asked about. Apiary never passes `--dangerously-skip-permissions`.

ACP updates to events:

| ACP | Event |
| --- | --- |
| `user_message_chunk` | On load only: part of a `message` with role `user`. Live, Apiary already has the text |
| `agent_message_chunk` | `text-delta`; at the next other item or the turn's end, a `message`. Chunks with one `messageId` belong together |
| `agent_thought_chunk` | `thinking-delta`; text kept for the `message` |
| `tool_call` | `message` with a `tool_use` block. If it is already `completed` or `failed` (on load), its `tool_result` follows at once |
| `tool_call_update` | Same uuid again with fuller input; when `completed` or `failed`, a `message` with a `tool_result` |
| `plan` | One `message` with a checklist when the turn ends. Never seen yet |
| `available_commands_update` | `commands` |
| `current_mode_update`, `config_option_update` | `options` |
| `session_info_update` | Journal title, never over a name the person gave |
| `usage_update` | `context` |
| Any other kind | Ignored; the kind's name is logged once |
| `session/prompt` result | `turn-ended`: `end_turn` → `done`, or `denied` when this turn's last card was denied and no text followed; `cancelled` → `interrupted`; `max_tokens`, `max_turn_requests` → `length`; `refusal` → `refused` |
| `session/prompt` error | `turn-ended` with `quota` when the text names a limit, else `failed`, and the text as `error` |
| Process ends, `-32000` | `exited` with a plain reason; `-32000` also reports `signed-out` |

Tool names and fields are translated, so the timeline draws them as it draws Claude's:

| agy | Timeline | Fields |
| --- | --- | --- |
| `run_command` | `Bash` | `CommandLine` → `command`; `toolSummary` → `description` |
| `read_file` | `Read` | `Path` → `file_path` |
| `write_file` | `Write` | `Path` → `file_path`, `Content` → `content` |
| `call_mcp_tool` | `mcp__<ServerName>__<ToolName>` | `Arguments` becomes the input |
| Any other | Its own name and title | Unchanged; a `diff` in its content is shown as one |

`rawOutput` is a string, or `{ output, exit_code }` for a command, whose `\r\n` and "Command exited with code" line are
cleaned.

Requests from agy:

| ACP | Apiary |
| --- | --- |
| `session/request_permission` | `permission-asked` with the translated name and input. `canAlwaysAllow` only if an `allow_always` option exists; today none does |
| Allow; Deny | The `allow_once`; `reject_once` option's `optionId`. Without one, the card stays and says so. Never a wider permission |
| Stop, or the process ends | `cancelled` |
| `elicitation/create`, 1 to 4 properties with 2 to 4 `oneOf` choices, each with an optional `_other` text | `permission-asked` as `AskUserQuestion`, the card Claude's questions use. A choice answers its `const`; typed text answers `<name>_other` |
| `elicitation/create` with plain text fields | `form-asked` |
| Any other form | Declined, with a line in the chat that shows the question and says to answer it in the next message |

**Conversations.** `list` and `load` use a short-lived `agy acp`, never while the provider is off. Auto-import adds rows
without text; text loads on an explicit import or on first open. Absence from the list never deletes anything.
`~/.gemini`, with its databases and logs, is never read.

**Usage.** `agy usage --json` with a 20-second limit, one run at a time. Each bucket gives a window: `usedPercent` is
`(1 - remaining_fraction) × 100`, the reset is `reset_time`. This account shows one weekly limit; others may add a
five-hour one. Other fields are dropped, never logged.

**Later.** A guarded Regent on agy is out of scope: its hooks can block a tool, but they fail open. So are an "own note"
by agy (a fork leaves a copy of the text on disk), playbooks over ACP (possible: MCP per session works) and fork.

### 6.3 Codex

A stub from Wave 1 that compiles, is reachable in the registry and does nothing: `probe` answers `not-available`, every
part is `null`, and the switch in Settings is disabled with the reason.

When the owner says yes, the likely route is `codex app-server` (JSON-RPC, but not ACP): `thread/*`, `turn/*`,
`item/*/requestApproval`. These names are from OpenAI's documentation. OpenAI describes this interface as experimental
in one place and as meant for products in another, so the open Codex items in
[antigravity.md](multi-provider/antigravity.md) come first. The engine would emit the same `NormalizedChatEvent`s, and
its journal would come from `thread/turns/list`.

## 7. Every feature by provider

"Hidden" means the control is absent. Claude is unchanged in every row, so its column says so once: all rows **work** on
Claude. Codex offers nothing in this version, so its column is **hidden** for every row; the last column says what it
could use later.

| Feature | Antigravity | Codex later |
| --- | --- | --- |
| New session in a terminal | Works | `codex` |
| New session as a chat | Adapted: the chat starts directly, with no terminal behind it | app-server |
| Resume | Works: the chat reloads the conversation, the terminal opens it | documented |
| Chat ↔ terminal on one conversation | Works, one at a time: opening one ends the other | unknown |
| Streamed text, thinking, tool calls | Works | documented |
| Permission cards | Adapted: Allow and Deny, no "Always allow". A deny ends the turn, and the chat says so | documented |
| Permission modes | Works; only the modes agy lists | needs its own mapping |
| Model menu | Works; list from agy, "Default" before it has answered. Model, effort and mode are kept across restarts | `model/list` |
| Effort | Works: low to extra high | documented |
| Images | Adapted: saved to disk and named by path in the message, as for Claude. Image prompts work in agy and can follow | documented |
| Stop; message during a turn | Works | documented |
| Send now | Hidden: a message joins the turn already | – |
| Slash commands | Works; agy's own list | unknown |
| `/btw` | Hidden: no proven run without tools | – |
| `/mcp` card, `/login` | Hidden. Signing in is done in agy's own terminal | – |
| Questions from the agent | Works for choices with a typed answer, on the same card as Claude's. Richer forms are declined with a line in the chat | – |
| Context ring | Works | documented |
| Background tasks list | Hidden | – |
| Reload session | Works: restarts the process and loads the conversation again | – |
| Fork | Hidden | documented |
| Playbooks, escalate to Regent | Hidden. Possible for chats later: MCP per session works | – |
| Sidebar, pin, groups, notes, rename in Apiary | Works | needs journal |
| Rename inside the CLI | Hidden: only Apiary's title changes | – |
| Import | Works: rows at once, text on an explicit import or first open | `thread/list` |
| Move to another worktree | Hidden: agy keeps the folder | – |
| Remove | Works: hidden in Apiary, its journal text removed, agy's own copy stays | – |
| Search of titles and text | Works, once the text is in the journal | needs journal |
| Find in transcript, copy, tool details | Works | needs journal |
| Running, waiting, idle in the sidebar | Works: from the chat, or read off the terminal's screen | – |
| Question card for a terminal prompt | Hidden: the prompt is answered in the terminal | – |
| Following a terminal to its session | Adapted: found after the first turn by folder and time (6.2). A `/resume` typed inside is not followed | – |
| Unsent text moved between terminal and chat | Hidden | – |
| Drafts | Works: kept by session id | works |
| Ctrl+Z warning | Hidden | – |
| Shell panes, git, merge requests, worktrees, VS Code | Works: no provider involved | works |
| Open elsewhere warning | Adapted: only an `agy` whose command line names the conversation is seen. The chat says that others are not | – |
| Several windows, tab moves, layout restore | Works | works |
| Remote windows | Works: provider, program and sign-in of the work machine | works |
| Scheduled message | Adapted: sent only while Apiary is open, and the dialog says so. Missed ones become the usual notice | – |
| Auto-continue after a limit | Hidden: no proven limit signal | documented limits |
| Continuity after an update or crash | Adapted: chats and terminals open again by id; the note leaves out Claude's scheduled jobs | – |
| Stopping leftover processes (reaping) | Adapted: the chat's own process group and its isolation unit. Claude's pid list is not used | – |
| Memory isolation of each process | Works | works |
| Accounts, sign-in token | Hidden: one account | `CODEX_HOME` |
| No answer for a long time | Works: a counter with Stop (6.2). New; not used for Claude | – |
| Data retention | Works: journals not used within the period lose their text | same |
| Usage meter | Works: beside Claude's, from `agy usage --json`. With an API key: not known yet, "unavailable" until then | documented |
| Switch to another provider in the chat | Works both ways. Note: written by Claude when leaving Claude; Apiary's draft when leaving Antigravity | needs its adapter |
| Regent: list, search, read, watch, message, start | Works, once `helpersReadAntigravity` is agreed. Before that these sessions are not shown to it | same |
| Regent, MR Desk, Scout **running on** it | Hidden: residents run on the assistant provider | – |
| Proactive work and investigations | Hidden: offers and investigations always start Claude sessions | – |
| Topic digests, history scan | Adapted: written by Claude about these sessions, with the same consent | – |
| Themes, pets' words | Works: made by Claude | same |
| Pets' remarks on titles and tool use | Hidden: Claude sessions only | – |
| Plugins in the session bar | Works: they need only the folder | works |
| Slack: Regent; `login` | Regent as above. `login` stays Claude only | – |
| Privacy: export and erase | Works: includes the journals | same |
| Diagnostics log | Works: ids and outcomes, never text or email | same |

## 8. How it behaves on screen

### 8.1 Choosing

Three places start a switch or a new session: the "+" button, the agent chip in the chat box, and a tab's menu. The chip
sits before the model menu and names the chat's agent.

- With only Claude on, the "+" button, menus and rows look exactly as today, with no badge.
- With a second provider on, "+" opens a menu: the default provider first ("New Claude session here"), then one row per
  provider, then the worktree rows. The file menu, worktree dialog and folder browser use the default provider. The
  worktree dialog has a provider choice.
- A provider that is switched on but not ready is shown disabled with its reason.

### 8.2 Badges and wording

- The badge is two letters in an outline of its own: **CC in a square, AG in a circle, CX in a hexagon**. It is drawn in
  the text colour, because colour means status in this app. Its accessible name is the provider's name. There are no
  vendor logos: Anthropic's terms restrict the use of Claude Code's name and logo in other products.
- **Tabs:** it stands between the status mark and the title, at a fixed size. A shrinking tab cuts the title first,
  never the badge. The tab's accessible name starts with the agent: "Antigravity, fix login".
- It is also on sidebar rows, the pane header, the tab list, the import dialog and Regent's session lists.
- It shows on **every** session, Claude's included, once a second provider is on or a session of another provider is
  open. With only Claude it is absent, as today.
- "Claude is working", "Message Claude" and similar words use the session's provider label.

### 8.3 Switching in a chat

1. The person opens the agent chip and picks "Antigravity". Providers that are off or not ready are listed with the
   reason.
2. The popup opens **at once** with Apiary's own draft in an editable box. Behind it, the old agent is asked for a
   better note.
3. When that note arrives, it replaces the draft if the person has typed nothing. If they have, their text stays and a
   link offers "Use Claude's note".
4. "Continue in Antigravity" can be pressed at any moment. It cancels a note still being written.
5. The new chat opens in the old tab's place with the note already sent, folded to one line: "Handover from Claude".
   Text left unsent in the old chat box moves to the new one. The person types on.

**The popup shows:** "Continue in Antigravity"; the folder and branch; the note, with who wrote it ("Written by Claude",
"Quick draft made by Apiary", "Edited by you"); "Sent to Google when you continue"; that the old chat stays in the
sidebar; Cancel and Continue. "Start without a note" empties the box.
"Add the recent conversation" puts the latest messages of both sides under the note, newest kept, as much as fits, with
no tool output. It uses no model, so it works at a limit; the popup offers it first when there is no writer.

**Who writes the note.** The draft is made on this machine, with no model: title, folder, branch, the first request, the
last request and the last answer, each cut to 4,000 characters. The old agent's note comes from `adapter.handover`:
goal, decisions, files changed, what is left, open questions. It runs on a copy of the conversation, with no tools and a
60-second limit, so the old session is not touched. Every note ends with a line the person can also edit: "Say in one or
two sentences where things stand, then wait. Change nothing yet." So the new agent does not start work before the person
speaks.

**When something is wrong:**

| Case | What happens |
| --- | --- |
| Old agent offline, signed out, out of quota, too slow, or it fails | The draft stays; one line says why. Continue works as before |
| Its limit is already known to be reached, or it is off | It is not asked. The draft is final at once |
| No writer for that provider (Antigravity, Codex) | "Quick draft made by Apiary"; no error is shown |
| Old session is still working | The button reads "Stop Claude and continue". The new agent is opened first, then the old one is stopped, then the note is sent. A failure to open stops nothing |
| Old session waits on a permission card | Same button; the card is answered as cancelled |
| New agent cannot start (not signed in, not found) | Nothing is created. The popup stays, with the text and the reason |
| New chat exists but the note is refused within 10 s (quota) | The new chat opens with the note in its chat box, unsent, and the error above it |
| The note fails later | It stays in the new chat as a message with the error and "Send again" |
| Another window switches the same chat at that moment | The second is refused with "already being switched" |
| Old chat is empty | No popup: the new chat simply opens |
| Old session is in a terminal | The same from the tab's menu. The new session is a chat if that provider has one |
| Remote window | The same; the work machine writes the note and runs the new agent |

The new header reads "Continues *title*" and links back; the old one links forward. Switching back is the same step
again and makes a third session. It does not reopen the first, whose agent would not know what happened since.

### 8.4 Residents

Residents work **on** every provider's sessions and **run** on Claude. Regent's tools name the provider of each session,
and `start_session` takes one: "start an Antigravity session in …". Without it, the person's default provider is used,
unless that one is withheld from residents; then it is Claude. What residents may see is decided in one place (4.8).

### 8.5 Settings → Providers

One block per provider: switch, state ("Ready, 1.6.3", "Not found", "Signed out: run `agy` in a terminal"), program path
with Check, default model, and one sentence on who receives the text. Each change saves at once. Antigravity's says:
"New terminals start in the mode set in agy, which may run commands without asking. Chats here ask first." Under Claude:
accounts and the usage meter, as links to their places. Above them: "New sessions use". Below them, one line: "Themes,
pets, summaries and residents use Claude."

### 8.6 Several meters in the status bar

- **One provider on:** the bar reads exactly as today.
- **Two or more:** one item each, in the fixed order Claude, Antigravity, Codex. Each starts with that provider's badge,
  then its text. The order never changes with focus, so an item stays where the eye expects it.
- **Antigravity's text** is its tightest limit: percent used and reset time. Hover lists every limit of every model
  group, as many as the command reports. Click opens the same kind of dashboard, with Refresh.
- **Colour** still means only urgency, with the same warning and danger levels, set per plugin.
- **Narrow bar:** each meter falls back to `short` ("82%"), badge kept. No meter is dropped.
- **Several Claude accounts:** as today, only the focused session's account shows. That filter applies to Claude's items
  alone. A focused Antigravity session shows Claude's default account.
- **Polling:** every 5 minutes, slower after a failure up to 15. The last value stays, marked stale. No polling while
  the provider is off. It can be hidden in Settings → Plugins like any other item.
- Problems have their own words: "sign in", "unavailable". One provider's failure never touches the other's.

## 9. Git and verification

### 9.1 Branches and worktrees

`feat/multi-provider-support` is the integration branch, in `.worktrees/multi-provider`. Each stream has its own branch
and worktree. Stream branches are named `mp/<id>`, because git cannot hold both `feat/multi-provider-support` and
`feat/multi-provider-support/a`. The commands are in [workstreams.md](multi-provider/workstreams.md).

Before each wave the lead merges `main` into the integration branch. No rebase, no stash, no push by agents. Agents
never edit `package.json`, `CHANGELOG.md` or guard baselines, except the few files listed for them in
[ownership.md](multi-provider/ownership.md). Root `CLAUDE.md` changes once, in step W1.4, because a guard wants the new
container and document named there. A stream that needs another of these changed says so in its report, and the lead does
it at the merge.

### 9.2 Gates

| When | Who | Commands |
| --- | --- | --- |
| Before each commit | agent | `npm run typecheck`, `npm run lint`, `npm test -- <its test files>` |
| Renderer streams, before done | agent | `npm run test:component -- <its files>`, `npm run ui:review` |
| Before each merge | lead | The Stop hook on the branch (command in the orchestration skill), diff read against the numbered requirements, `trim-comments` |
| After each merge | lead | `npm run typecheck && npm run lint && npm test` |
| After Waves 1, 2a and 2c | lead | also `npm run test:component` and `npm run test:e2e:smoke` |
| After Wave 3, before the PR | lead | all of the above, `npm run test:e2e`, `npm run test:claude-compat`, and the checklist in [antigravity.md](multi-provider/antigravity.md) |

Merge order. Wave 1: steps 1 to 6. Then A. Only then are B1, B2, C1 and C2 started; they merge in that order. Then J.
Wave 3: E1, E2, D, F, and last the lead's commit that adds Antigravity to `RELEASED_PROVIDERS`. All merges are
`--no-ff`. A stream that fails after another's merge is fixed on its own branch.

### 9.3 Version and changelog

The lead bumps the version and writes one changelog section in the merge commit of each stream, with the subject
`feat(providers): X.Y.Z — summary`. `versionConsistency.test.ts` needs both to agree. Publishing is separate and only on
the owner's word. A release in the middle is safe: with `RELEASED_PROVIDERS` holding only Claude, the registry reads
every other provider as "not available" and no screen offers it, whatever the settings file says.
`APIARY_PREVIEW_PROVIDERS=1` lifts that in development and test runs. It is ignored in a packaged app.

## 10. Tests

### 10.1 Fakes come first

- `tests/fixtures/fake-agy.mjs`: `--version`; `usage --json`; `acp`, replaying recorded turns; and a terminal that draws
  the recorded screens. Its scripts are the experiment samples, copied to `tests/fixtures/agy/` (ids, paths and email
  are already replaced): handshake and errors, permission allowed and denied, question and mid-turn message, load of a
  terminal session, load after a lost turn, 503 silence, `usage.json`, and the terminal states. An unknown update, a
  crash and `-32000` are added by hand.
- `tests/fixtures/fake-codex.mjs`: `--version` only.
- No test can reach a real CLI. The end-to-end harness and the contract world write `providers.antigravity.binary` and
  `providers.codex.binary` to the fakes. A test-only variable, `APIARY_NO_PATH_PROVIDERS=1`, makes a missing path mean
  "not found" instead of a search of `PATH`. A second, `APIARY_AGY_DATA_DIR`, passes `--gemini-dir` for the live suite,
  so it keeps its files in a scratch folder.

### 10.2 Layers

| Layer | What it proves |
| --- | --- |
| Unit | Fold table, ACP mapping table, capability narrowing, guards, journal, prune scope, launch commands |
| Contract, on the fake and the real main | Each new channel, with refused bad arguments |
| Integration | Each stream against stub adapters; after 2b, stream J runs an Antigravity chat through `ChatService`, a switch there and back, and refill after a restart; a database from version 1 |
| Component | Every hidden or adapted row of section 7 that has a control; a Claude-only window has no provider control |
| UI scenarios | Badge on tabs, "+" menu, switch popup (writing, written, failed), two meters, Providers section, chat box, denied turn, silent agent, each at 620, 900 and 1400 px |
| Real `agy` | `tests/agy-compat/`, opt-in, records the version checked as `tests/claude-compat/` does |

### 10.3 End-to-end budget

The budget is exactly 177 and all are used. Two new specs in `tests/e2e/providers.spec.ts`, paid for by two merges, keep
`tests/e2e/budget.json` unchanged:

| New | Paid for by merging |
| --- | --- |
| `an Antigravity chat runs beside a Claude terminal, and its permission card is answered in the chat` (`@smoke`) | In `newSession.spec.ts`: "a pending new session also offers a shell toggle…" and "opening a pending session's shell shows its prompt immediately…" become one test |
| `switching a chat to Antigravity opens a linked chat with the edited note sent` | In `pluginBar.spec.ts`: "…gets a button showing its number" and "clicking the merge-request button opens it…" become one test |

Both merged tests keep every assertion. The merged `newSession` test still checks that the prompt is **visible** before
any click or typing. No raise is needed.

## 11. Risks

These come on top of the four in section 1.

| Risk | Likelihood | What limits it |
| --- | --- | --- |
| Stream A changes how Claude behaves | Medium | Chat start stays synchronous and playbooks stay where they are; command-line tests unedited; the Claude compatibility suite; A runs alone |
| agy updates itself and breaks a pane | Medium | Version shown and compared with the last checked one; a notice, not a block |
| A replay from `session/load` differs from the journal each time, so it is rewritten often | Medium | `reconcile` compares role and text, not ids; test with a recorded replay |
| Claude's account token reaches another program | Low, severe | Environment comes only from the adapter; a test on the spawned environment |
| A helper gets text the consent does not cover | Medium | Every path of 4.8 asks as it reads; an architecture test |
