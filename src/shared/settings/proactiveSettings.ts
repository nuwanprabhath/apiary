import { isRecord } from '../guards'
import { isResidentKindId } from '../domain/residents'
import { TIME_RE } from './residents'
import { ACTION_GROUPS, type ActionGroup, type GroupMode, type Importance, type LearnedRule, type Routine } from '../domain/proactive'

export interface HoursWindow { days: number[]; start: string; end: string }

export interface ProactiveSettings {
  enabled: boolean
  shadow: boolean
  workHours: HoursWindow
  quietHours: { start: string; end: string }
  awayDetection: { enabled: boolean; awayAfterMinutes: number; lockCountsAsAway: boolean }
  slackWhenAway: Exclude<Importance, 'minor'>
  slackOutsideHours: Exclude<Importance, 'minor'>
  unseenWaitMinutes: number
  groups: Record<ActionGroup, GroupMode>
  rules: LearnedRule[]
  routines: Routine[]
  reviewEveryMinutes: number
  maxAutonomousPerDay: number
  maxInvestigations: number
  nameUsersInSlack: boolean
  desktopNotifications: boolean
  /** The local date ("YYYY-MM-DD") "off today" applies to, or null. */
  offToday: string | null
}

export const MORNING_TRIAGE_TEMPLATE = [
  'Weekdays, deliver by the time set above. For each nightly schedule named here: <project and schedule ids>',
  '1. Still running: say so with an ETA and check back when it finishes (remind_me_at).',
  '2. Read its failures (its diagnose report, or a skill you name here).',
  '3. Passed on retry: one line. Offline or timeout flake: offer a retry and report the result.',
  '   Real regression: investigate the root cause in a worktree session per cluster, then ask whether to create MRs.',
  '4. A status page built from these runs (its schedule named here): if its last run failed, or is over 3 h old within work hours, offer to retry it.',
  '5. Send the morning brief.',
].join('\n')

export const PROACTIVE_DEFAULTS: ProactiveSettings = {
  enabled: false,
  shadow: true,
  workHours: { days: [1, 2, 3, 4, 5], start: '08:30', end: '17:00' },
  quietHours: { start: '21:00', end: '06:30' },
  awayDetection: { enabled: false, awayAfterMinutes: 30, lockCountsAsAway: true },
  slackWhenAway: 'important',
  slackOutsideHours: 'important',
  unseenWaitMinutes: 15,
  groups: { nudgeSession: 'ask', investigate: 'ask', ciWrite: 'ask', mrViaSession: 'ask', startWork: 'ask' },
  rules: [],
  routines: [
    { id: 'situation-review', name: 'Situation review', enabled: true, days: [1, 2, 3, 4, 5], time: '08:30', instructions: 'Review the goals and what they depend on. Say what is at risk and offer the natural next step.', builtin: 'situationReview', allowsInvestigate: false },
    { id: 'morning-triage', name: 'Morning nightly triage', enabled: false, days: [1, 2, 3, 4, 5], time: '06:00', deliverBy: '06:45', instructions: MORNING_TRIAGE_TEMPLATE, builtin: 'morningTriage', allowsInvestigate: true },
  ],
  reviewEveryMinutes: 60,
  maxAutonomousPerDay: 20,
  maxInvestigations: 3,
  nameUsersInSlack: false,
  desktopNotifications: true,
  offToday: null,
}

const isHhmm = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v)
const isDays = (v: unknown): v is number[] => Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
const intBetween = (v: unknown, lo: number, hi: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
const MODES = ['act', 'ask', 'off']
const isMode = (v: unknown): v is GroupMode => MODES.includes(String(v))

function isRoutine(v: unknown): v is Routine {
  return isRecord(v) && isResidentKindId(v.id) && typeof v.name === 'string' && v.name.length > 0 && v.name.length <= 80
    && typeof v.enabled === 'boolean' && isDays(v.days) && isHhmm(v.time) && (v.deliverBy === undefined || isHhmm(v.deliverBy))
    && typeof v.instructions === 'string' && v.instructions.length <= 8000 && typeof v.allowsInvestigate === 'boolean'
    && (v.builtin === undefined || v.builtin === 'situationReview' || v.builtin === 'morningTriage')
}

function isRule(v: unknown): v is LearnedRule {
  return isRecord(v) && typeof v.id === 'string' && (ACTION_GROUPS as readonly unknown[]).includes(v.group) && MODES.includes(String(v.mode))
    && isRecord(v.scope) && (v.source === 'suggested' || v.source === 'user') && typeof v.createdAt === 'number'
    && isRecord(v.evidence) && Array.isArray(v.evidence.offerIds) && Array.isArray(v.evidence.actionIds)
}

/**
 * A `proactive` value read from settings.json, field by field: a missing or malformed field is its
 * default, so a wrong `enabled` reads as off and a wrong `shadow` as on. Groups fall back one by one;
 * malformed rules and routines are dropped, and a routines value that is not a list is the defaults.
 */
export function loadProactive(raw: unknown): ProactiveSettings {
  if (!isRecord(raw)) return PROACTIVE_DEFAULTS
  const d = PROACTIVE_DEFAULTS
  const pick = <K extends keyof ProactiveSettings>(key: K): ProactiveSettings[K] => {
    const probe = { ...d, [key]: raw[key] }
    return isProactiveSettings(probe) ? probe[key] : d[key]
  }
  const g = isRecord(raw.groups) ? raw.groups : {}
  const groups = { ...d.groups }
  for (const k of ACTION_GROUPS) { const m = g[k]; if (isMode(m)) groups[k] = m }
  const out: ProactiveSettings = {
    enabled: raw.enabled === true,
    shadow: raw.shadow !== false,
    workHours: pick('workHours'), quietHours: pick('quietHours'), awayDetection: pick('awayDetection'),
    slackWhenAway: pick('slackWhenAway'), slackOutsideHours: pick('slackOutsideHours'), unseenWaitMinutes: pick('unseenWaitMinutes'),
    groups,
    rules: Array.isArray(raw.rules) ? raw.rules.filter(isRule).slice(0, 200) : d.rules,
    routines: Array.isArray(raw.routines) ? raw.routines.filter(isRoutine).slice(0, 30) : d.routines,
    reviewEveryMinutes: pick('reviewEveryMinutes'), maxAutonomousPerDay: pick('maxAutonomousPerDay'), maxInvestigations: pick('maxInvestigations'),
    nameUsersInSlack: pick('nameUsersInSlack'), desktopNotifications: pick('desktopNotifications'), offToday: pick('offToday'),
  }
  return isProactiveSettings(out) ? out : PROACTIVE_DEFAULTS
}

export function isProactiveSettings(v: unknown): v is ProactiveSettings {
  if (!isRecord(v)) return false
  const w = v.workHours, q = v.quietHours, a = v.awayDetection, g = v.groups
  return typeof v.enabled === 'boolean' && typeof v.shadow === 'boolean'
    && isRecord(w) && isDays(w.days) && isHhmm(w.start) && isHhmm(w.end)
    && isRecord(q) && isHhmm(q.start) && isHhmm(q.end)
    && isRecord(a) && typeof a.enabled === 'boolean' && intBetween(a.awayAfterMinutes, 5, 240) && typeof a.lockCountsAsAway === 'boolean'
    && (v.slackWhenAway === 'important' || v.slackWhenAway === 'urgent')
    && (v.slackOutsideHours === 'important' || v.slackOutsideHours === 'urgent')
    && intBetween(v.unseenWaitMinutes, 1, 240)
    && isRecord(g) && ACTION_GROUPS.every((k) => MODES.includes(String(g[k])))
    && Array.isArray(v.rules) && v.rules.length <= 200 && v.rules.every(isRule)
    && Array.isArray(v.routines) && v.routines.length <= 30 && v.routines.every(isRoutine)
    && intBetween(v.reviewEveryMinutes, 15, 480) && intBetween(v.maxAutonomousPerDay, 0, 200) && intBetween(v.maxInvestigations, 0, 10)
    && typeof v.nameUsersInSlack === 'boolean' && typeof v.desktopNotifications === 'boolean'
    && (v.offToday === null || (typeof v.offToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.offToday)))
}
