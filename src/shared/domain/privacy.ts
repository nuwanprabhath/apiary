import { isRecord } from '../guards'
import type { Guard } from '../ipc/guards'

/** Each automatic processing that strict mode holds until the user agrees to it. */
export const PRIVACY_FEATURES = [
  'backgroundDigest',
  'residentCycles',
  'slackBridge',
  'gitlabLookups',
  'spellDictionaries',
  'proactiveRegent',
  'proactiveSlack',
  'gitlabWatching',
  'presenceDetection',
  'learningFromActions',
  'helpersReadAntigravity',
  'helpersReadCodex',
  'helpersReadOpenCode',
  'claudeUsage',
] as const
export type PrivacyFeature = (typeof PRIVACY_FEATURES)[number]

export interface PrivacyConsent {
  /** Epoch ms. */
  grantedAt: number
  /** `migrated`: the feature was already on before strict mode existed. */
  source: 'user' | 'migrated'
}
export type PrivacyConsents = Partial<Record<PrivacyFeature, PrivacyConsent>>

export interface PrivacyDisclosure {
  label: string
  recipient: string
  sends: string
  when: string
}

/** One line per recipient, shown in Settings → Privacy and in each consent dialog. */
export const PRIVACY_DISCLOSURES: Record<PrivacyFeature, PrivacyDisclosure> = {
  backgroundDigest: {
    label: 'Background topic summaries',
    recipient: 'Anthropic',
    sends: "the text of your Claude Code sessions (your messages and Claude's replies), about 40,000 characters at a time, to write topic summaries",
    when: 'in the background while Regent is on duty',
  },
  residentCycles: {
    label: 'Scheduled resident checks',
    recipient: 'Anthropic',
    sends: "a resident's check-in prompt and what it reads for it, such as merge request and ticket titles, descriptions, comments and their authors' names",
    when: "on the resident's own schedule, without you starting it",
  },
  slackBridge: {
    label: 'Slack connection',
    recipient: 'Slack',
    sends: 'the messages you send Regent from Slack, and its replies with excerpts of your sessions and their progress',
    when: 'every few seconds while the Slack connection is on',
  },
  gitlabLookups: {
    label: 'GitLab merge request status',
    recipient: 'your GitLab server',
    sends: 'the repository and branch name of each session you open, to look up its merge request',
    when: 'when a session with a GitLab remote is shown',
  },
  spellDictionaries: {
    label: 'Spelling dictionaries (Linux)',
    recipient: 'Google',
    sends: "a request for your language's dictionary, which reveals your IP address and language",
    when: 'once, the first time spelling is checked on Linux',
  },
  proactiveRegent: {
    label: 'Proactive Regent',
    recipient: 'Anthropic',
    sends: 'snapshots of your goals, the state of watched pipelines, jobs and merge requests, session topic summaries, fenced excerpts of session turns when an offer needs them, and what your status commands write when Regent runs them',
    when: 'when something changes, on your routines and on the situation review, without you starting it',
  },
  proactiveSlack: {
    label: 'Proactive Slack messages',
    recipient: 'Slack',
    sends: 'offer summaries, ids and links, the morning brief and follow-up reports',
    when: 'when you are away or outside your hours and something is worth telling you',
  },
  gitlabWatching: {
    label: 'Watching pipelines and merge requests',
    recipient: 'your GitLab server',
    sends: 'requests for the state of the pipelines, jobs, runners and merge requests your goals and routines name',
    when: 'every 2 to 10 minutes while something is watched',
  },
  presenceDetection: {
    label: 'Away detection',
    recipient: 'Nobody: it stays on this computer',
    sends: 'nothing; reads how long since your last input, whether the screen is locked, and whether Apiary is in front',
    when: 'every 30 seconds, keeping only the current state',
  },
  learningFromActions: {
    label: 'Learning from what you do',
    recipient: 'Nobody: it stays on this computer',
    sends: 'nothing; keeps a log of actions (what, when, which item, never text), whose labels reach Anthropic only under Proactive Regent',
    when: 'as you act in Apiary or on a watched pipeline',
  },
  helpersReadAntigravity: {
    label: 'Claude helpers reading Antigravity chats',
    recipient: 'Anthropic',
    sends: 'the text and titles of your Antigravity sessions',
    when: 'when you ask Regent about them, when a resident checks on its own, and in background summaries',
  },
  helpersReadCodex: {
    label: 'Claude helpers reading Codex chats',
    recipient: 'Anthropic',
    sends: 'the text and titles of your Codex sessions',
    when: 'when you ask Regent about them, when a resident checks on its own, and in background summaries',
  },
  helpersReadOpenCode: {
    label: 'Claude helpers reading OpenCode chats',
    recipient: 'Anthropic',
    sends: 'the text and titles of your OpenCode sessions',
    when: 'when you ask Regent about them, when a resident checks on its own, and in background summaries',
  },
  claudeUsage: {
    label: 'Claude usage meter',
    recipient: 'Anthropic',
    sends: "a request for your plan's usage limits, made by Claude Code with its own sign-in, which Apiary never reads",
    when: 'every few minutes while the meter is on',
  },
}

export const isPrivacyFeature: Guard<PrivacyFeature> = (v): v is PrivacyFeature =>
  PRIVACY_FEATURES.some((f) => f === v)

const isPrivacyConsent = (v: unknown): v is PrivacyConsent =>
  isRecord(v)
  && typeof v.grantedAt === 'number' && Number.isFinite(v.grantedAt) && v.grantedAt > 0
  && (v.source === 'user' || v.source === 'migrated')

/**
 * True for any plain record: the stored consents are never thrown away whole for one bad or
 * unknown entry (a newer build's feature, a hand edit). `cleanPrivacyConsents` drops those.
 */
export const isPrivacyConsents: Guard<PrivacyConsents> = (v): v is PrivacyConsents =>
  isRecord(v) && !Array.isArray(v)

/** Keeps only known features with a well-formed consent. */
export function cleanPrivacyConsents(v: unknown): PrivacyConsents {
  if (!isRecord(v)) return {}
  const out: PrivacyConsents = {}
  for (const feature of PRIVACY_FEATURES) {
    const entry = v[feature]
    if (isPrivacyConsent(entry)) out[feature] = { grantedAt: entry.grantedAt, source: entry.source }
  }
  return out
}

/** The one rule: strict off means allowed; strict on means allowed only with a consent. */
export function privacyAllows(strict: boolean, consents: PrivacyConsents, feature: PrivacyFeature): boolean {
  return !strict || consents[feature] !== undefined
}

export interface PurgeRequest {
  /** search.db: cleared and rebuilt. */
  searchIndex: boolean
  /** knowledge.db digests. */
  digests: boolean
  logs: boolean
  /** residents/*\/history.json, notes.json, MR desk state. */
  residentHistory: boolean
  /** slack.json tasks and awaiting (keeps token, channel, owner). */
  slackMessages: boolean
  pastedImages: boolean
  /** scheduled/*.log and *.done, never a pending message. */
  scheduledLogs: boolean
  /** apiary.db renames, notes, archived rows. */
  sessionMetadata: boolean
  /** proactive.json and proactive-actions.json emptied, learned rules, routines and status commands reset, the agent token removed. */
  proactiveData: boolean
  /**
   * The text in Apiary's copies of non-Claude conversations (the sessions stay listed). Offered only
   * when another agent is in use, so a request may leave it out.
   */
  providerJournals?: boolean
  /** Also delete the posts Regent made to Slack recently (main fixes how far back). Not an item: it has no target of its own. */
  deleteRecentSlackPosts?: boolean
}

/** The boolean items of a request, each with a purge target. */
export type PurgeItem = Exclude<keyof PurgeRequest, 'deleteRecentSlackPosts'>

const PURGE_ITEMS = [
  'searchIndex', 'digests', 'logs', 'residentHistory', 'slackMessages', 'pastedImages', 'scheduledLogs', 'sessionMetadata', 'proactiveData',
] as const satisfies readonly PurgeItem[]

export interface PurgeResult {
  removedBytes: number
  /** `slackPosts`: Regent's recent Slack posts that could not be deleted. */
  failed: { item: PurgeItem | 'slackPosts'; reason: string }[]
}

/** The keys a request may leave out. */
const OPTIONAL_PURGE = ['providerJournals', 'deleteRecentSlackPosts'] as const satisfies readonly (keyof PurgeRequest)[]

/** Every item a boolean, and nothing else. */
export const isPurgeRequest: Guard<PurgeRequest> = (v): v is PurgeRequest =>
  isRecord(v)
  && Object.keys(v).every((k) => ([...PURGE_ITEMS, ...OPTIONAL_PURGE] as readonly string[]).includes(k))
  && PURGE_ITEMS.every((k) => typeof v[k] === 'boolean')
  && OPTIONAL_PURGE.every((k) => v[k] === undefined || typeof v[k] === 'boolean')

/** A request for nothing, to set the items one feature produced on. */
const NO_PURGE: PurgeRequest = Object.freeze({
  searchIndex: false, digests: false, logs: false, residentHistory: false,
  slackMessages: false, pastedImages: false, scheduledLogs: false, sessionMetadata: false, proactiveData: false,
})

/** What withdrawing a feature's consent offers to delete with it. */
export function purgeFor(feature: PrivacyFeature): PurgeRequest | null {
  if (feature === 'backgroundDigest') return { ...NO_PURGE, digests: true }
  if (feature === 'slackBridge') return { ...NO_PURGE, slackMessages: true }
  if (feature === 'proactiveRegent' || feature === 'learningFromActions') return { ...NO_PURGE, proactiveData: true }
  if (feature === 'proactiveSlack') return { ...NO_PURGE, slackMessages: true, deleteRecentSlackPosts: true }
  return null
}

export interface PrivacyStatus {
  strict: boolean
  consents: PrivacyConsents
  disclosures: Record<PrivacyFeature, PrivacyDisclosure>
  retentionDays: number
  /** What privacy mode has refused since Apiary started and still refuses: why a feature is quiet. */
  held: PrivacyFeature[]
}

