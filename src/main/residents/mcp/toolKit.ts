import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import { log } from '../../log/logger'
import type { DeliveredResult } from '@shared/domain/chat'
import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { ProviderId, SessionId, SessionProvider } from '@shared/domain/ids'
import { COULD_NOT_ACT_PREFIX, type CheckBack, type GatedCall, type Goal, type Importance, type Reach, type NewOfferInput, type Offer, type OfferAction, type OfferOutcome, type Routine, type SubjectRef } from '@shared/domain/proactive'
import type { Escalation } from '@shared/domain/escalation'
import type { AnswerPart } from '@shared/answerPart'
import type { GitlabReadRequest } from '@shared/gitlabReads'
import type { CardAnswer, CardPolicy, ResidentAttention, ResidentTurnOrigin } from '@shared/domain/residents'
import type { SessionKnowledge } from '../../knowledge/types'
import type { ResidentCapability } from '../kinds'
import type { ResidentApproval, ResidentUserActions } from '../kindTypes'
import type { ResidentSpace } from '../residentSpace'
import type { DeskControls } from './deskControl'
import { withFullIds } from './fullIds'

/** What a tool answers: text for the model, and whether it is an error the model should see as one. */
export interface ToolResult {
  text: string
  isError: boolean
}

/** What the tools reach in Apiary. Ids only: no tool takes or returns a filesystem path. */
export interface ToolDeps {
  /** Null until the knowledge index is wired in; the session tools then say so. */
  knowledge: SessionKnowledge | null
  /** A session Apiary knows (in the session store, not deleted), by id; null for any other id. */
  session(id: string): { title: string; provider?: SessionProvider } | null
  /** The ids of the sessions `session` knows that start with this, a few at most; absent in a test of other tools. */
  sessionsStarting?(start: string): string[]
  /** Whether the session has a chat or a terminal running; absent where nothing can tell. */
  isRunning?(id: SessionId): boolean
  /** Asks the windows to show the session (`openSessionRequested`). */
  openSession(id: SessionId): void
  /** Every open tab, as the windows last reported them, and the window in front. */
  openTabs(): { windowNumber: number; key: string; view: string; label: string | null; provider?: SessionProvider }[]
  /** Absent where only Claude can be met: a test of other tools. */
  providers?: ToolProviders
  focusedWindow(): number | null
  residents: ResidentControl
  /** Absent where nothing approves (a test of other tools): `approve_mr` and `request_user_action` then say so. */
  approval?: ApprovalControl
  /** The session driver and Slack, once the desk has started; null (or absent) before and after. */
  desk?: () => DeskControls | null
  /** Proactive mode's gate, offers and reads; null (or absent) while the mode is off. */
  proactive?: () => ProactiveControl | null
  /** The person's own CI job ops behind their card, whatever proactive mode is doing; null (or absent) where none is wired. */
  ciJobs?: () => CiJobs | null
  /** The escalations worker sessions sent; null (or absent) where none are wired. */
  escalations?: () => EscalationControl | null
}

/** What the tools know of providers. A session of a provider `mayRead` refuses is unknown to every tool. */
export interface ToolProviders {
  /** A second provider is in play, so lines name every session's agent. */
  several(): boolean
  /** The person's default for a new session. */
  defaultProvider(): ProviderId
  mayRead(provider: SessionProvider): boolean
  /** How many sessions of each provider are not shown to residents; none listed when nothing is. */
  withheld(): { provider: ProviderId; count: number }[]
}

/** What Regent's escalation tools reach; `main/escalations/` implements it, so `residents/` never imports it. */
export interface EscalationControl {
  list(status: 'open' | 'answered' | 'all'): Escalation[]
  /** Delivers to the session that asked and marks it answered; a refusal says why (unknown id, not open). */
  answer(id: string, text: string): Promise<{ ok: true; how: DeliveredResult; title: string } | { ok: false; why: string }>
}

/** A CI job op the person asked for: their card in the resident's chat, then glab on Allow. */
export interface CiJobs {
  /** What glab said, or null when the person did not allow it. */
  run(residentId: string, op: 'retry' | 'cancel', project: string, jobId: number): Promise<string | null>
}

/** What the offer tools and the write-tool gate reach; the container's adapter implements it. */
export interface ProactiveControl {
  /**
   * Checks and consumes: implemented by `gateAndConsume` in `proactive/gateKeeper.ts`. An approved
   * offer is spent by the call it allows, so `offerId` names the offer this call spent (null when
   * a rule allowed it or the origin is ungated: user, slack). The caller then owes that offer a
   * `report`, whether the action worked or not.
   */
  gate(call: GatedCall): { ok: true; offerId: string | null } | { ok: false; why: string }
  /**
   * What a write allowed without the person's own request owes the executor: the daily and retry caps, taken now, and the
   * pre-flight (the job or session still fits). `release` gives the caps back when the write fails; `offerId` is the offer the
   * gate spent, or null for a rule.
   */
  guard(action: OfferAction, offerId: string | null): Promise<{ ok: true; release(): void; slotId: string } | GuardRefusal>
  /**
   * Starts a read-only investigation session (a new worktree in a repository), marked under `slotId`
   * before its claude launches; the executor's slot taken under that id is freed when the session
   * ends. `slotId` null (a person's own request) takes no slot. Throws when investigations are not
   * available: there is never an unrestricted start in its place.
   */
  investigate(a: { folderId: string; message: string; worktree: WorktreeCreateRequest | null; slotId: string | null }): Promise<{ sessionId: string; text: string }>
  /** Where something of this importance reaches the owner now, by the ladder offers use ('slack' only with the proactiveSlack consent). */
  reach(importance: Importance): Reach
  /** Notes in the Activity tab that a Slack thread of this importance was started (never its text). */
  logNotice(importance: Importance): void
  offer(input: NewOfferInput): { offer: Offer; outcome: OfferOutcome }
  /** Adds a report to an offer (the `report` transition); the answer says so when there is no such offer. */
  report(offerId: string, text: string): string
  /** The offers waiting for the owner's answer. */
  list(): Offer[]
  /** Open offers and the last day's, newest first. */
  recent(): Offer[]
  /** Runs a CI job op. `skipCard` is true when an approved offer or a rule already allows it; null when the user denied. */
  ciCard(op: 'retry' | 'cancel', project: string, jobId: number, skipCard: boolean): Promise<string | null>
  /** An allowlisted GET through glab, as text. Any turn but the person's own reads only with the GitLab watching consent. */
  gitlabRead(ask: GitlabReadRequest, origin: ResidentTurnOrigin): Promise<string>
  /** Runs the owner's status command of that name as they wrote it, or lists the names when null; `part` is what is wanted of its output. Any turn but the person's own needs the `proactiveRegent` consent. */
  statusCommand(name: string | null, part: AnswerPart, origin: ResidentTurnOrigin): Promise<ToolResult>
  goals: GoalControl
  brief(b: BriefInput): Promise<string>
  /** Regent's own check-back at `at`; the clock wakes it then. */
  remindAt(at: number, about: string, subject?: SubjectRef): CheckBack
  /** Every check-back still waiting, soonest first or not. */
  checkBacks?(): CheckBack[]
  /** Removes a waiting check-back; false when no such id waits. */
  dropCheckBack?(id: string): boolean
  routines(): Routine[]
  /** Adds a routine, or with `id` replaces that non-built-in one; a sentence when it cannot. */
  setRoutine(r: RoutineInput): Routine | string
}

export interface RoutineInput {
  id?: string
  name: string
  /** 0 = Sunday … 6 = Saturday. */
  days: number[]
  /** Local "HH:MM". */
  time: string
  instructions: string
}

/** What the morning brief says; `proactive/slackFormat.ts` declares the same shape. */
export interface BriefInput {
  nightlies: string[]
  doneForYou: string[]
  goalsAtRisk: string[]
  offers: Offer[]
}

export interface GoalControl {
  all(): Goal[]
  track(i: { title: string; deadline?: number; sources: SubjectRef[]; watching: SubjectRef[]; inferred: boolean }): Goal
  update(id: string, patch: { title?: string; deadline?: number | null; status?: Goal['status'] }): Goal | string
  watch(id: string, subject: SubjectRef): Goal | string
}

/** What the status and attention tools do to the calling resident. */
export interface ResidentControl {
  statusText(residentId: string): string
  /** Sets (or, with null, clears) what it needs the user for; it persists until the user opens its popup. */
  setAttention(residentId: string, attention: ResidentAttention | null): void
  setActivity(residentId: string, text: string): void
  /** The enabled residents. */
  names(): { id: string; name: string; kindId: string; state: string; setupNeeded: string | null }[]
  /** Sends the other resident a note; throws, in words, when it cannot. */
  ask(fromId: string, toName: string, text: string): { id: string; name: string }
  /** Runs the other resident's cycle now; throws, in words, when it cannot. */
  check(fromId: string, toName: string): { id: string; name: string }
  /** The kind of a configured resident, enabled or not (a claude turned off mid-turn keeps running); null for an id that is none. */
  kindOf(residentId: string): string | null
  /** What started the turn the resident is in, or its last one (`own` before any). */
  currentOrigin(residentId: string): ResidentTurnOrigin
}

/** What `approve_mr` and `request_user_action` reach for the resident the token names. */
export interface ApprovalControl {
  /** Its kind's approval, or null for a kind without one. */
  approvalOf(residentId: string): ResidentApproval | null
  /** Its kind's user actions, or null for a kind without them. */
  userActionsOf(residentId: string): ResidentUserActions | null
  /** Its "Ask before acting on GitLab" option: whether it asks with a card, and how long one waits. */
  cardPolicy(residentId: string): CardPolicy
  /** Whether the person typed MR `iid` in its chat. */
  userNamed(residentId: string, iid: number): boolean
  /** Shows the user a permission card with main's summary; resolves with their answer. */
  askUser(residentId: string, tool: string, summary: string, waitMs: number | null): Promise<CardAnswer>
  /** Runs a kind argv (`{bin:<name>}` expanded) in its space with its env plus `extraEnv`; resolves with stdout. */
  run(residentId: string, argv: string[], extraEnv: Record<string, string>): Promise<string>
  /** Its space folder, where the kind's nonce file goes. */
  spaceDir(residentId: string): string
}

/** Who is calling: the resident the bearer token belongs to. */
export interface ToolCall {
  residentId: string
  space: ResidentSpace
}

/** A tool as the server sees it: its listing, and a call that validates its arguments first. */
export interface Tool {
  name: string
  capability: ResidentCapability
  description: string
  inputSchema: Record<string, unknown>
  /** The listing instead, while a provider besides Claude is switched on. */
  otherAgents?: { description: string; inputSchema: Record<string, unknown> }
  call: (args: unknown, call: ToolCall, deps: ToolDeps) => Promise<ToolResult>
}

interface ToolSpec<A> extends Omit<Tool, 'call'> {
  /** Returns the arguments if they are valid, else a sentence saying what is wrong. */
  parse: (args: Record<string, unknown>) => A | string
  run: (args: A, call: ToolCall, deps: ToolDeps) => Promise<ToolResult> | ToolResult
}

export function tool<A>(spec: ToolSpec<A>): Tool {
  const { parse, run, ...listing } = spec
  return {
    ...listing,
    call: async (args, call, deps) => {
      const whole = withFullIds(spec.name, isRecord(args) ? args : {}, deps)
      if (typeof whole === 'string') return fail(whole)
      const parsed = parse(whole)
      if (typeof parsed === 'string') return fail(parsed)
      return run(parsed, call, deps)
    },
  }
}

/** `settled`: the offer the call spent already carries the reason (superseded or reported), so the caller reports nothing more. */
export interface GuardRefusal { ok: false; why: string; settled: boolean }

const REPORT_MAX = 500

/**
 * Tells the offer a gated call spent how it went (no-op when it spent none). The text is cut at
 * `REPORT_MAX`; a report that cannot be written is logged and never changes what the caller returns.
 */
export function reportSpent(control: ProactiveControl, offerId: string | null, worked: boolean, what: string): void {
  if (offerId === null) return
  const line = `${worked ? 'Done: ' : COULD_NOT_ACT_PREFIX}${what}`
  try {
    control.report(offerId, line.length > REPORT_MAX ? `${line.slice(0, REPORT_MAX - 1)}…` : line)
  } catch (e) {
    log.warn('proactive', 'could not report a spent offer', { error: errorMessage(e) })
  }
}

export const ok = (text: string): ToolResult => ({ text, isError: false })
export const fail = (text: string): ToolResult => ({ text, isError: true })

export const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v : null)
export const intIn = (v: unknown, min: number, max: number): number | null =>
  (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null)
