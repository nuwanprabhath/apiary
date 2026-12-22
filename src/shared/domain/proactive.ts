import { isOneOf, isRecord } from '../guards'
import type { RegentMessage } from './regentMessages'

export type Importance = 'minor' | 'important' | 'urgent'
/** The most subjects one goal watches. */
export const MAX_WATCHING = 20
export const IMPORTANCES: readonly Importance[] = ['minor', 'important', 'urgent']
export const IMPORTANCE_RANK: Record<Importance, number> = { minor: 0, important: 1, urgent: 2 }

export type ActionGroup = 'nudgeSession' | 'investigate' | 'ciWrite' | 'mrViaSession' | 'startWork'
export const ACTION_GROUPS: readonly ActionGroup[] = ['nudgeSession', 'investigate', 'ciWrite', 'mrViaSession', 'startWork']
export type GroupMode = 'act' | 'ask' | 'off'

export type Presence =
  | { kind: 'here'; sessionId: string | null }
  | { kind: 'inApiary'; idleSeconds: number }
  | { kind: 'away'; sinceMs: number; reason: 'idle' | 'locked' | 'asleep' | 'holiday' }
  | { kind: 'outsideHours'; reason: 'hours' | 'dayOff' | 'offToday' }

export type SubjectRef =
  | { type: 'session'; id: string }
  | { type: 'pipeline'; project: string; id: number }
  | { type: 'job'; project: string; id: number }
  | { type: 'schedule'; project: string; id: number }
  | { type: 'mr'; project: string; iid: number }
  | { type: 'routine'; id: string }
  | { type: 'checkBack'; id: string }
  | { type: 'goal'; id: string }

/** One stable string per subject: the key watchers, rules and reservations compare. */
export function subjectKey(s: SubjectRef): string {
  switch (s.type) {
    case 'session': return `session:${s.id}`
    case 'pipeline': return `pipeline:${s.project}:${String(s.id)}`
    case 'job': return `job:${s.project}:${String(s.id)}`
    case 'schedule': return `schedule:${s.project}:${String(s.id)}`
    case 'mr': return `mr:${s.project}:${String(s.iid)}`
    case 'routine': return `routine:${s.id}`
    case 'checkBack': return `checkBack:${s.id}`
    case 'goal': return `goal:${s.id}`
  }
}

export type SignalKind =
  | 'sessionQuestion' | 'sessionStalled' | 'sessionDied' | 'pipelineNotFollowedUp'
  | 'pipelineStuck' | 'pipelineOverrun' | 'pipelineBlocked' | 'pipelineFailed' | 'pipelineFinished'
  | 'mrConflict' | 'mrPipelineFailed' | 'mrPipelineRequested' | 'mrDraftsStale'
  | 'routineDue' | 'checkBackDue' | 'goalItemChanged' | 'reviewDue'

export interface Signal {
  id: string
  kind: SignalKind
  at: number
  subject: SubjectRef
  goalId?: string
  baseImportance: Importance
  /** Ids, states and durations only; never free text. */
  facts: Record<string, string | number | boolean>
  /** A session's own words; fenced as untrusted wherever it reaches Regent. */
  untrustedText?: string
}

export type Reach = 'none' | 'inApp' | 'slack'
export type Decision =
  | { route: 'drop'; why: string }
  | { route: 'wait'; recheckAt: number; why: string }
  | { route: 'wake'; reach: Reach; why: string }

export type OfferAction =
  | { kind: 'sendToSession'; sessionId: string; message: string; resumeFirst?: boolean }
  | { kind: 'startSession'; folderId: string; worktree?: { name: string; branch: string }; message: string; investigate: boolean }
  | { kind: 'askResident'; residentId: string; message: string }
  | { kind: 'ciJob'; op: 'retry' | 'cancel'; project: string; jobId: number }

/** The message or prompt a choice sends or starts with; a CI job carries none. */
export function actionText(a: OfferAction): string | null {
  return a.kind === 'ciJob' ? null : a.message
}

/**
 * What one choice acts on, named by main from its own data (the session store, the folders, the residents), never from the
 * agent's text. `resolved` is false when main cannot find the target; such a choice cannot be approved.
 */
export interface ChoiceTarget {
  resolved: boolean
  /** The session title, folder name, resident name or project, or why it is unknown. */
  name: string
  /** A short id, a branch or a job id; empty when there is none. */
  detail: string
}

export type OfferState =
  | 'offered' | 'approved' | 'declined' | 'edited' | 'delegated' | 'reported' | 'expired' | 'withdrawn' | 'superseded'
/** What became of an offer as it was made. */
export type OfferOutcome = 'waiting' | 'held' | 'ruled' | 'shadow' | 'off'
export const FINAL_OFFER_STATES: readonly OfferState[] = ['declined', 'reported', 'expired', 'withdrawn', 'superseded']

/** How a report on an offer whose action never ran begins (a cap refused it, a check threw, the call failed); learning ignores such an offer. */
export const COULD_NOT_ACT_PREFIX = 'Could not act: '

export type OfferAnswer =
  | { kind: 'yes' }
  | { kind: 'no' }
  | { kind: 'choice'; index: number }
  | { kind: 'edit'; text: string }

export interface Offer {
  id: string
  createdAt: number
  expiresAt: number
  group: ActionGroup
  importance: Importance
  goalId?: string
  signalIds: string[]
  /** The subject the pre-flight re-reads and reservations key on. */
  subject: SubjectRef
  summary: string
  why: string
  /** 1 to 3; yes means choice 0. */
  choices: OfferAction[]
  state: OfferState
  chosen: number | null
  answers: { at: number; via: 'slack' | 'apiary'; answer: OfferAnswer }[]
  reports: { at: number; text: string }[]
  autonomous: boolean
  /** Where it was posted, and which choices that post showed in full (`shown`) or only as "open Apiary to read it" (`cut`); a Slack yes is judged by these. */
  slack?: { channel: string; ts: string; shown?: number[]; cut?: number[] }
}

/** What an old final offer shrinks to after 14 days: enough for learning, no text. */
export interface OfferEvidence {
  id: string
  at: number
  group: ActionGroup
  scopeKey: string
  outcome: 'approved' | 'declined' | 'superseded' | 'expired' | 'withdrawn'
}

export interface Goal {
  id: string
  title: string
  status: 'inferred' | 'confirmed' | 'done' | 'dismissed'
  deadline?: number
  createdAt: number
  closedAt?: number
  sources: SubjectRef[]
  watching: SubjectRef[]
  standing?: { routineId: string }
}

export type FailureKind = 'timeout' | 'offlineFlake' | 'infra' | 'regression' | 'unknown'

export interface RuleScope {
  project?: string
  scheduleId?: number
  jobPattern?: string
  failureKind?: FailureKind
  folderId?: string
}

/**
 * Which scope keys narrow a rule: `gate.ts` checks project and folder on a call, the engine job name
 * and failure kind on an offer; nothing checks `scheduleId`. A key added to `RuleScope` does not
 * compile until it is listed here.
 */
const SCOPE_NARROWS: Record<keyof RuleScope, boolean> = { project: true, folderId: true, jobPattern: true, failureKind: true, scheduleId: false }
export const hasEnforcedScope = (scope: RuleScope): boolean =>
  (Object.keys(SCOPE_NARROWS) as (keyof RuleScope)[]).some((k) => SCOPE_NARROWS[k] && scope[k] !== undefined)

export interface LearnedRule {
  id: string
  group: ActionGroup
  mode: GroupMode
  scope: RuleScope
  source: 'suggested' | 'user'
  createdAt: number
  evidence: { offerIds: string[]; actionIds: string[] }
  limits?: { oncePerPipeline?: boolean }
}

export interface Routine {
  id: string
  name: string
  enabled: boolean
  /** 0 = Sunday … 6 = Saturday. */
  days: number[]
  /** Local "HH:MM". */
  time: string
  deliverBy?: string
  instructions: string
  builtin?: 'situationReview' | 'morningTriage'
  allowsInvestigate: boolean
}

export type ActionKind = 'jobRetried' | 'jobCancelled' | 'answeredSessionQuestion' | 'openedItem' | 'answeredOffer' | 'sentToSession' | 'supersededByUser'

export interface ActionEvent {
  id: string
  at: number
  kind: ActionKind
  subject: SubjectRef
  /** Regent's label of the kind ("told it to investigate"); never message text. */
  label?: string
}

export interface CheckBack {
  id: string
  at: number
  about: string
  subject?: SubjectRef
}

export interface ActivityEntry {
  id: string
  at: number
  kind: 'autonomous' | 'shadow' | 'superseded' | 'report' | 'missedRoutine'
  text: string
  offerId?: string
  undoable: boolean
}

/** What the renderer sees. */
export interface ProactiveState {
  enabled: boolean
  shadow: boolean
  offers: Offer[]
  /** For each offer id, what each of its choices acts on, in choice order. */
  targets: Record<string, ChoiceTarget[]>
  goals: Goal[]
  activity: ActivityEntry[]
  /** The newest messages Regent sent to sessions, newest first, and what became of each. */
  messages: RegentMessage[]
  /** The suggestions waiting for a yes ("stop asking about X?"). */
  suggestions: RuleSuggestion[]
  /** Whether the agents' read-only GitLab token is set. Never the token. */
  agentTokenSet: boolean
}

export interface RuleSuggestion {
  id: string
  rule: Omit<LearnedRule, 'id' | 'createdAt' | 'source'>
  question: string
}

export type GoalAction = { kind: 'confirm' } | { kind: 'dismiss' } | { kind: 'done' } | { kind: 'edit'; title: string; deadline: number | null }
export type RuleAction = { kind: 'delete' } | { kind: 'mode'; mode: GroupMode } | { kind: 'acceptSuggestion'; suggestionId: string } | { kind: 'rejectSuggestion'; suggestionId: string }

const isBounded = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max
const isId = (v: unknown): v is string => isBounded(v, 64) && /^[A-Za-z0-9_-]+$/.test(v)
const GROUP_MODES: readonly GroupMode[] = ['act', 'ask', 'off']

export function isOfferAnswer(v: unknown): v is OfferAnswer {
  if (!isRecord(v)) return false
  if (v.kind === 'yes' || v.kind === 'no') return true
  if (v.kind === 'choice') return typeof v.index === 'number' && Number.isInteger(v.index) && v.index >= 0 && v.index < 3
  return v.kind === 'edit' && isBounded(v.text, 2000)
}

export function isGoalAction(v: unknown): v is GoalAction {
  if (!isRecord(v)) return false
  if (v.kind === 'confirm' || v.kind === 'dismiss' || v.kind === 'done') return true
  return v.kind === 'edit' && isBounded(v.title, 200) && (v.deadline === null || (typeof v.deadline === 'number' && v.deadline > 0))
}

export function isRuleAction(v: unknown): v is RuleAction {
  if (!isRecord(v)) return false
  if (v.kind === 'delete') return true
  if (v.kind === 'mode') return typeof v.mode === 'string' && (GROUP_MODES as readonly string[]).includes(v.mode)
  return (v.kind === 'acceptSuggestion' || v.kind === 'rejectSuggestion') && isId(v.suggestionId)
}

export const isProactiveId = isId

/** The project segment of a GitLab REST path that `glab api` is given: a numeric id, or a path with only `%2F` escaped. */
export const GITLAB_PROJECT_SEGMENT = '(?:\\d+|[A-Za-z0-9_.-]+(?:%2[Ff][A-Za-z0-9_.-]+)+)'

/** A token to keep, or null to forget it: one line, no spaces, 8 to 200 characters. */
export const isAgentTokenOrNull = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length >= 8 && v.length <= 200 && /^\S+$/.test(v))

/** What the gate judges: the action, the offer it claims (if any), and whose turn asked. */
export interface GatedCall { action: OfferAction; offerId: string | null; origin: 'user' | 'slack' | 'note' | 'cycle' | 'own' | 'proactive' }

/** What Regent's `offer` tool supplies; main adds id, times, state and answers. */
export interface NewOfferInput {
  group: ActionGroup
  importance: Importance
  subject: SubjectRef
  summary: string
  why: string
  choices: OfferAction[]
  goalId?: string
  signalIds: string[]
}

export const FAILURE_KINDS: readonly FailureKind[] = ['timeout', 'offlineFlake', 'infra', 'regression', 'unknown']
export const isFailureKind = (v: unknown): v is FailureKind => typeof v === 'string' && (FAILURE_KINDS as readonly string[]).includes(v)
export const isActionGroup = (v: unknown): v is ActionGroup => typeof v === 'string' && (ACTION_GROUPS as readonly string[]).includes(v)

// Element guards for our own files: a damaged entry is dropped and the rest kept (as `scheduleStore.ts` does).
const OFFER_STATES: readonly OfferState[] = ['offered', 'approved', 'declined', 'edited', 'delegated', 'reported', 'expired', 'withdrawn', 'superseded']
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isShortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

export function isSubjectRef(v: unknown): v is SubjectRef {
  if (!isRecord(v)) return false
  switch (v.type) {
    case 'session': case 'routine': case 'checkBack': case 'goal': return isBounded(v.id, 200)
    case 'pipeline': case 'job': case 'schedule': return isBounded(v.project, 300) && isNum(v.id)
    case 'mr': return isBounded(v.project, 300) && isNum(v.iid)
    default: return false
  }
}

export function isOfferAction(v: unknown): v is OfferAction {
  if (!isRecord(v)) return false
  switch (v.kind) {
    case 'sendToSession': return isBounded(v.sessionId, 200) && isShortText(v.message, 8000)
    case 'startSession': return isBounded(v.folderId, 200) && isShortText(v.message, 8000) && typeof v.investigate === 'boolean'
    case 'askResident': return isBounded(v.residentId, 200) && isShortText(v.message, 8000)
    case 'ciJob': return (v.op === 'retry' || v.op === 'cancel') && isBounded(v.project, 300) && isNum(v.jobId)
    default: return false
  }
}

export function isOffer(v: unknown): v is Offer {
  return isRecord(v) && isId(v.id) && isNum(v.createdAt) && isNum(v.expiresAt) && isActionGroup(v.group) && isOneOf(IMPORTANCES, v.importance)
    && Array.isArray(v.signalIds) && isSubjectRef(v.subject) && isShortText(v.summary, 2000) && isShortText(v.why, 4000)
    && Array.isArray(v.choices) && v.choices.length >= 1 && v.choices.length <= 3 && v.choices.every(isOfferAction)
    && isOneOf(OFFER_STATES, v.state) && (v.chosen === null || isNum(v.chosen)) && Array.isArray(v.answers) && Array.isArray(v.reports)
    && typeof v.autonomous === 'boolean'
}

export function isOfferEvidence(v: unknown): v is OfferEvidence {
  return isRecord(v) && isId(v.id) && isNum(v.at) && isActionGroup(v.group) && isShortText(v.scopeKey, 600)
    && isOneOf(['approved', 'declined', 'superseded', 'expired', 'withdrawn'] as const, v.outcome)
}

export function isGoal(v: unknown): v is Goal {
  return isRecord(v) && isId(v.id) && isBounded(v.title, 200) && isOneOf(['inferred', 'confirmed', 'done', 'dismissed'] as const, v.status)
    && isNum(v.createdAt) && Array.isArray(v.sources) && v.sources.every(isSubjectRef) && Array.isArray(v.watching) && v.watching.every(isSubjectRef)
}

/** The longest check-back note: the tool that takes it and the store that reads it back agree on it. */
export const CHECK_BACK_ABOUT_MAX = 1000

export function isCheckBack(v: unknown): v is CheckBack {
  return isRecord(v) && isId(v.id) && isNum(v.at) && isBounded(v.about, CHECK_BACK_ABOUT_MAX) && (v.subject === undefined || isSubjectRef(v.subject))
}

export function isActivityEntry(v: unknown): v is ActivityEntry {
  return isRecord(v) && isId(v.id) && isNum(v.at) && isOneOf(['autonomous', 'shadow', 'superseded', 'report', 'missedRoutine'] as const, v.kind)
    && isShortText(v.text, 4000) && typeof v.undoable === 'boolean'
}

const ACTION_KINDS: readonly ActionKind[] = ['jobRetried', 'jobCancelled', 'answeredSessionQuestion', 'openedItem', 'answeredOffer', 'sentToSession', 'supersededByUser']
export function isActionEvent(v: unknown): v is ActionEvent {
  return isRecord(v) && isId(v.id) && isNum(v.at) && isOneOf(ACTION_KINDS, v.kind) && isSubjectRef(v.subject) && (v.label === undefined || isShortText(v.label, 200))
}

/** One thing "Learn from my history" suggests; the person ticks the ones to keep. */
export interface HistorySuggestion {
  id: string
  kind: 'rule' | 'routine'
  text: string
  sessions: string[]
  rule?: Omit<LearnedRule, 'id' | 'createdAt' | 'source'>
  routine?: Routine
}

export const isHistoryKeepIds = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 20 && v.every(isId)
