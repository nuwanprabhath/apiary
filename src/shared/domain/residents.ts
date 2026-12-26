import type { SessionId } from './ids'
import type { ChatPermissionMode } from './chat'
import type { UsageGap } from './provider'

export type { TicketAction, TicketList } from './residentTickets'

/**
 * Resident agents: always-on agents that live in Apiary (the first is Regent, a chief of staff over
 * every Claude session). A *kind* is declared in code (`src/main/residents/kinds.ts`); a *resident*
 * is a configured instance of one, with its own name, schedule, model and private space. What
 * crosses to the renderer is data only — the appearance is chosen from closed sets the renderer
 * knows how to draw, as status-bar plugins' icons are.
 */

declare const kindBrand: unique symbol

/** A kind's id: a slug (see `isResidentKindId`). Which ids exist is main's `KindRegistry`, not a type. */
export type ResidentKindId = string & { readonly [kindBrand]: 'ResidentKindId' }

const KIND_ID_RE = /^[a-z0-9-]{1,40}$/

/** Lower-case letters, digits and `-`, at most 40 characters. */
export const isResidentKindId = (v: unknown): v is ResidentKindId => typeof v === 'string' && KIND_ID_RE.test(v)

/** The built-in kinds' ids. */
export const REGENT_KIND = 'regent' as ResidentKindId
export const MR_DESK_KIND = 'mr-desk' as ResidentKindId
export const SCOUT_KIND = 'scout' as ResidentKindId

/**
 * Regent is a bee in a gold halo; the MR desk a honey pot whose dipper stirs, in an amber glow;
 * Scout a compass in a honeycomb cell whose needle seeks, in an ember glow.
 */
export type ResidentGlyph = 'bee' | 'honeypot' | 'compass'
export type ResidentPalette = 'gold' | 'amber' | 'ember'
export type ResidentAnimation = 'halo' | 'stir' | 'seek'

/**
 * What kind of work a working resident is doing, for a kind whose glyph moves differently for each
 * (`ResidentKind.phaseOf`): `fetch` while it reads from outside (Scout's needle spins), `think`
 * while it weighs what it read (the needle sweeps, searching).
 */
export type ResidentPhase = 'fetch' | 'think'

/** How far a long step of a working resident has got (Scout's "Reading tickets 120 of 420"), from its kind's `progress`. */
export interface ResidentProgress {
  /** What the step is ("Reading tickets"). */
  label: string
  done: number
  total: number
  /** Roughly how long the rest will take, from the pace so far; null until there is a pace to go by. */
  etaMs: number | null
}

export interface ResidentAppearance {
  glyph: ResidentGlyph
  palette: ResidentPalette
  animation: ResidentAnimation
}

/** Days are 0 (Sunday) to 6; `start`/`end` are local `HH:MM`, and an `end` at or before `start` crosses midnight. */
export interface ResidentSchedule {
  days: number[]
  start: string
  end: string
}

export interface ResidentConfig {
  id: string
  kind: ResidentKindId
  name: string
  enabled: boolean
  /** A `claude --model` value: an alias or a full id. */
  model: string
  digestModel: string
  schedule: ResidentSchedule
  /** Background work pauses at or above this share of the 5-hour limit; 0 never pauses. */
  pauseAboveUsagePercent: number
  /** How its claude asks before using a tool, as chat mode offers (`auto` by default). */
  permissionMode: ChatPermissionMode
  /** How far back the digest reaches, by last activity; null digests the whole history. */
  digestLookback: DigestLookback | null
  /** The kind's own settings (the MR desk's GitLab project and clone), by the kind's field keys. */
  options: Record<string, string>
  /** How often a kind with a cycle runs it, one of `CYCLE_MINUTES`; null is the kind's default. */
  cycleEveryMinutes: number | null
}

/** The choices for how often a cycle runs. */
export const CYCLE_MINUTES = [5, 10, 15, 30, 60] as const

/** The quick-action id that runs a kind's cycle now ("Check now" in Settings). */
export const CYCLE_ACTION_ID = 'cycle'

/** A kind's cycle as the status reports it. */
export interface ResidentCycle {
  everyMinutes: number
  /** When the next one is due (epoch ms); off duty, the first one after it comes on duty; null when it never will. */
  nextAt: number | null
  /** Whether the turn running now is a cycle Apiary started. */
  running: boolean
  /** Set while the scheduled cycle waits for the person's OK in Settings → Privacy; "Check now" still runs. */
  paused: 'consent' | null
}

export interface DigestLookback {
  amount: number
  unit: 'days' | 'weeks' | 'months'
}

/** Something a resident needs the user for (MRs waiting, a question): drives the "needs you" look. */
export interface ResidentAttention {
  /** How many things wait; 0 with a summary is a single unnumbered thing. */
  count: number
  summary: string
  /** The history message it is about: the answer of a turn the resident's claude started on its own (the oldest unread, when several were counted). */
  messageId?: string
}

/**
 * Something only the user can finish (the MR desk's unpublished drafts, which nobody else sees
 * until they publish them). Shown on the badge until it is done, apart from `attention`, which the
 * popup opening clears.
 */
export interface ResidentPending {
  count: number
  /** "2 unpublished drafts". */
  summary: string
  /** Where they are ("!1735", "!1730 (2)"). */
  items: string[]
  /** The kind's quick action that shows them in the chat (Scout's "What's for me"), for "Show the update". */
  showAction?: string
}

/** The attention a resident shows while a tool use waits for Allow or Deny. */
export const WAITING_FOR_OK = 'Waiting for your OK'

/** The attention a resident gets when a turn its claude started on its own (a background task ended) wrote an answer. */
export const NEW_UPDATE: ResidentAttention = { count: 1, summary: 'New update' }

/** A tool use its claude is waiting on the user to allow or deny, shown in the popup. */
export interface ResidentPermissionRequest {
  requestId: string
  tool: string
  /** One line saying what it wants to do ("Run: glab mr list"). */
  summary: string
}

/** A right-click action on the badge; the kind declares them, main runs them by id. */
export interface ResidentQuickAction {
  id: string
  label: string
  /** One sentence saying what it does and what comes back, shown by the menu's info icon; empty shows none. */
  description: string
  /** Whether choosing it from the badge's menu also opens the popup; false runs it in the background, the badge showing it works. */
  opensPopup: boolean
  /** A destructive action's question ("Erase everything Scout keeps?"): offered only in Settings, behind it, never in the menu. Null for an ordinary one. */
  confirm: string | null
}

/** asleep: disabled, or outside its schedule with nothing running. working: answering or digesting. */
export type ResidentState = 'asleep' | 'idle' | 'working'

export interface ResidentStatus {
  id: string
  kind: ResidentKindId
  name: string
  enabled: boolean
  state: ResidentState
  /** A few words on what it is doing now ("Reading API auth"); never null while `working`. */
  activity: string | null
  /** What kind of work that is, for a kind that draws it (`ResidentKind.phaseOf`); null otherwise and when not working. */
  phase: ResidentPhase | null
  /** How far its current long step has got, while working, for a kind that reports it; null otherwise. */
  progress: ResidentProgress | null
  /** Whether its schedule is active now. */
  onDuty: boolean
  appearance: ResidentAppearance
  /** Background digest progress, or null for a kind that does not digest. */
  digest: { done: number; total: number } | null
  /** Why the background digest is held ('consent': waiting for the OK in Settings → Privacy; 'usage': over the usage limit), else null. */
  digestPaused: 'consent' | 'usage' | null
  /** Why it has no usage to pause at (`pauseAboveUsagePercent`), so that it never pauses; null when it has, or does not digest. */
  usageGap: UsageGap | null
  /** What it needs the user for, or null. */
  attention: ResidentAttention | null
  /** What waits on the user to finish, or null. */
  pending: ResidentPending | null
  /** Tool uses waiting for Allow or Deny, oldest first. */
  permissions: ResidentPermissionRequest[]
  /** The kind's own right-click actions, after the common ones (open chat, settings, pause). */
  quickActions: ResidentQuickAction[]
  /** Why it cannot run yet ("Set the GitLab project in Settings"), or null when it is ready. */
  setupNeeded: string | null
  /** Whether its kind keeps a ticket list (`residentTickets`): the popup then has a Tickets tab. */
  hasTickets: boolean
  /** Its kind's cycle, or null for a kind without one. */
  cycle: ResidentCycle | null
  /** Its tool calls that came back refused or failed since Apiary started, the latest kind first: a resident stuck on one shows here. */
  refusals: ResidentRefusal[]
}

/** One kind of refused or failed tool call: the tool, the first line of what it answered (numbers as #), how often. */
export interface ResidentRefusal { tool: string; reason: string; count: number; lastAt: number }

/** A tool's name as a person reads it: Apiary's own without Claude Code's `mcp__apiary__` prefix. */
export const apiaryToolName = (tool: string): string => (tool.startsWith('mcp__apiary__') ? tool.slice('mcp__apiary__'.length) : tool)

export interface ResidentMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  /** Epoch ms. */
  at: number
  /** True while the assistant is still writing it. */
  streaming: boolean
  /** A quick action the person chose (its label), drawn as a chip rather than a bubble. */
  action?: true
  /** A user message that came from Slack rather than the popup. */
  via?: 'slack'
  /** A message main gave the resident itself (a session's turn ended), drawn like an `action` chip. */
  note?: true
  /** A note, or the answer to one, of a turn that found nothing to do: kept for the log, not drawn in the chat. */
  quiet?: true
}

/** What started a resident's turn: the popup, Slack, a note main gave it, its cycle or a quick action, a turn proactive mode opens on its own, or claude itself (a background task ended). */
export type ResidentTurnOrigin = 'user' | 'slack' | 'note' | 'cycle' | 'own' | 'proactive'

/** Whether the person asked for this turn themselves (the popup or Slack); any other origin is Regent acting on its own. */
export const isPersonsTurn = (origin: ResidentTurnOrigin): boolean => origin === 'user' || origin === 'slack'

/** A finished turn of a resident, with its final assistant text ('' for none). */
/** One refused or failed tool call of a resident, told when its turn ends (`ResidentService.onRefusal`). */
export interface ResidentRefused {
  residentId: string
  tool: string
  text: string
  /** Its tool and wording are new since Apiary started. */
  novel: boolean
  /** The same tool worked later in the turn: the resident put the call right itself. */
  recovered: boolean
}
export type ToolRefused = Omit<ResidentRefused, 'residentId'>

export interface ResidentTurn {
  residentId: string
  text: string
  origin: ResidentTurnOrigin
  /** What the Activity tab says when the turn found nothing to do and its chat entries were hidden. */
  quiet?: string
  /** Claude Code ended the turn by refusing its login: its own report, never read from the resident's words. */
  loginRefused?: boolean
}

/** A message added or updated (matched by `message.id`). */
export interface ResidentMessagePush {
  residentId: string
  message: ResidentMessage
}

export type SessionHitReason = 'ref' | 'topic' | 'text' | 'title'

/** A session `find_sessions` (or the instant matches) found, and why. */
export interface SessionHit {
  sessionId: SessionId
  title: string
  folder: string
  branch: string | null
  /** Epoch ms. */
  lastActive: number
  reason: SessionHitReason
  /** The matched topic's title, when the hit came from a digest. */
  topic: string | null
  snippet: string | null
}

/** The link form an answer uses to cite a session; the renderer draws it as a chip that opens it. */
export const SESSION_LINK_PREFIX = 'apiary://session/'

/**
 * The option that decides whether a resident asks with a card before a GitLab action. `''` (the
 * default): no cards. `'on'`: a card for every action, waiting until answered. A number of minutes:
 * a card that is taken down unanswered after that long.
 */
export const ASK_BEFORE_ACTING = 'askBeforeActing'
/** The time limits a card may have, in minutes. */
export const CARD_LIMIT_MINUTES = [5, 15, 60] as const

/** Whether a resident asks with a card, and how long a card waits (null: until answered). */
export type CardPolicy = { cards: false } | { cards: true; waitMs: number | null }

/** The `ASK_BEFORE_ACTING` option read as a policy; anything it does not know means no cards. */
export function cardPolicy(option: string | undefined): CardPolicy {
  if (option === 'on') return { cards: true, waitMs: null }
  const minutes = CARD_LIMIT_MINUTES.find((m) => String(m) === option)
  return minutes === undefined ? { cards: false } : { cards: true, waitMs: minutes * 60_000 }
}

/** The person's answer on a card: unanswered when it ran out of time or the chat stopped. */
export type CardAnswer = 'allow' | 'deny' | 'unanswered'

/** One of a kind's own settings, as the Settings section draws it. A folder is picked in main, never typed. */
export interface ResidentOptionField {
  key: string
  label: string
  help: string
  /** A toggle is stored as `'on'` or `''` (off); a choice as one of its `choices`' values. */
  input: 'text' | 'folder' | 'toggle' | 'choice'
  required: boolean
  /** A choice's options, the first being what an unset option means. */
  choices?: readonly { value: string; label: string }[]
  /** Its value is the GitLab project whose `#12` and `!34` the resident's chat links to. */
  linksReferences?: true
}

/** What the renderer knows of a kind: enough to offer "Add …" and draw its option fields. */
export interface ResidentKindInfo {
  id: ResidentKindId
  defaultName: string
  blurb: string
  optionFields: ResidentOptionField[]
  /** Whether it drives the background digest (so the lookback and Re-digest apply). */
  digests: boolean
  /** Whether it approves MRs (the `gitlab.approve` capability), so its messages earn Approve and Publish buttons. */
  approvesMrs: boolean
  appearance: ResidentAppearance
  /** Its cycle's default interval in minutes, or null for a kind without a cycle. */
  cycleMinutes: number | null
}
