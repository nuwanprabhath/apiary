/**
 * The IPC channels of the Claude helpers: resident agents (Regent and Scout), Regent's desk over
 * Slack, proactive Regent, playbooks, and the privacy consents that gate what the helpers may read.
 */
import { invoke, event } from '../define'
import { str, bool, arr, tuple } from '../guards'
import type { SessionId } from '../../domain/ids'
import type {
  ResidentConfig, ResidentKindId, ResidentKindInfo, ResidentMessage, ResidentMessagePush, ResidentStatus, SessionHit,
  TicketAction, TicketList,
} from '../../domain/residents'
import {
  isAgentTokenOrNull, isGoalAction, isHistoryKeepIds, isOfferAnswer, isProactiveId, isRuleAction, type GoalAction,
  type HistorySuggestion, type OfferAnswer, type ProactiveState, type RuleAction,
} from '../../domain/proactive'
import { isSlackConfigChange, type SlackConfigChange, type SlackStatus } from '../../domain/slack'
import {
  isPrivacyFeature, isPurgeRequest, type PrivacyFeature, type PrivacyStatus, type PurgeRequest, type PurgeResult,
} from '../../domain/privacy'
import {
  isPlaybookDraft, isPlaybookId, type PlaybookDraft, type PlaybookListItem, type PlaybookSessionInfo,
} from '../../playbooks/types'
import {
  sessionIdArg, residentIdArg, residentKindArg, residentTextArg, residentTokenArg, ticketActionArg,
} from '../argGuards'

export const HELPERS_IPC = {
  // Resident agents (`main/residents/`). All `local`: a resident is this machine's.
  /** Every configured resident's status. */
  residentsList: invoke<[], ResidentStatus[]>('apiary:residents-list', tuple()),
  /** Some resident's status changed (state, activity, schedule, settings): all of them again. */
  residentsChanged: event<[statuses: ResidentStatus[]]>('apiary:residents-changed'),
  /** Adds a resident of `kind` with the kind's defaults and a fresh id (disabled until the user enables it). */
  residentsAdd: invoke<[kind: ResidentKindId], ResidentConfig>('apiary:residents-add', tuple(residentKindArg)),
  /** The resident's visible chat, oldest first. */
  residentHistory: invoke<[id: string], ResidentMessage[]>('apiary:resident-history', tuple(residentIdArg)),
  /** A message added to or updated in a resident's chat (streamed text arrives as repeated updates of one message). */
  residentMessage: event<[push: ResidentMessagePush]>('apiary:resident-message'),
  /** Sends to an enabled resident; answers at once with up to 3 sessions the index matched, before the model replies. */
  residentSend: invoke<[id: string, text: string], SessionHit[]>('apiary:resident-send', tuple(residentIdArg, residentTextArg)),
  /** Stops the resident's running turn. */
  residentStop: invoke<[id: string], void>('apiary:resident-stop', tuple(residentIdArg)),
  /** Empties the resident's chat and forgets its claude session. */
  residentClear: invoke<[id: string], void>('apiary:resident-clear', tuple(residentIdArg)),
  /** Stops the resident's claude and starts it again on the same session, re-reading settings and permissions. */
  residentRestart: invoke<[id: string], void>('apiary:resident-restart', tuple(residentIdArg)),
  /** Forgets every topic digest and starts the digest again. */
  residentRedigest: invoke<[id: string], void>('apiary:resident-redigest', tuple(residentIdArg)),
  /** Allows or denies a tool use the resident waits on (`ResidentStatus.permissions`); an id already answered is ignored. */
  residentPermissionAnswer: invoke<[id: string, requestId: string, allow: boolean], void>(
    'apiary:resident-permission-answer', tuple(residentIdArg, residentTokenArg, bool)),
  /** Runs one of the kind's quick actions (`ResidentStatus.quickActions`): a prompt goes to the chat, a command's output is added to it. */
  residentQuickAction: invoke<[id: string, actionId: string], void>('apiary:resident-quick-action', tuple(residentIdArg, residentTokenArg)),
  /** The user opened the resident's popup: clears what it flagged (`attention`). */
  residentSeen: invoke<[id: string], void>('apiary:resident-seen', tuple(residentIdArg)),
  /** Opens the folder dialog (in main) for one of the kind's folder options and stores the choice; answers the stored value, or null when cancelled. */
  residentPickFolder: invoke<[id: string, key: string], string | null>('apiary:resident-pick-folder', tuple(residentIdArg, residentTokenArg)),
  /** A remote window's stand-in for the dialog: stores the folder an in-app browse (`folderBrowse*`) is showing, by its id, and answers the stored value. */
  residentUseBrowsedFolder: invoke<[id: string, key: string, browseId: string], string>('apiary:resident-use-browsed-folder', tuple(residentIdArg, residentTokenArg, str)),
  /** The kind's ticket list (Scout's), or null when it has none, or none yet. */
  residentTickets: invoke<[id: string], TicketList | null>('apiary:resident-tickets', tuple(residentIdArg)),
  /** Notes, clears a note on, backlogs or unbacklogs one ticket; answers the list after it. */
  residentTicketAction: invoke<[id: string, action: TicketAction], TicketList | null>('apiary:resident-ticket-action', tuple(residentIdArg, ticketActionArg)),
  /** Every kind: its name, blurb, option fields, whether it digests and its look, for "Add …" and the settings fields. */
  residentKinds: invoke<[], ResidentKindInfo[]>('apiary:resident-kinds', tuple()),
  /** A resident asked to show this session: the front window focuses its tab, or opens it in the focused pane. */
  openSessionRequested: event<[sessionId: SessionId]>('apiary:open-session-requested'),
  // Playbooks (`main/playbooks/`): the work machine's, so a remote window edits those.
  // `playbooksChanged` follows every change: a save, a delete, a follow, a remembered fill-in, a pause.
  /** Every playbook, with the sessions that followed it. */
  playbooksList: invoke<[], PlaybookListItem[]>('apiary:playbooks-list', tuple()),
  /** Creates (`id` null) or replaces a playbook; main runs `checkPlaybook` and refuses with its sentences. The list after. */
  playbooksSave: invoke<[draft: PlaybookDraft], PlaybookListItem[]>('apiary:playbooks-save', tuple(isPlaybookDraft)),
  /** Removes a playbook and its follows; an unknown id changes nothing. The list after. */
  /** Puts the playbooks in this order (Settings' drag); an unknown id is ignored, one not named keeps its place after the rest. The list after. */
  playbooksReorder: invoke<[ids: string[]], PlaybookListItem[]>('apiary:playbooks-reorder', tuple(arr(str))),
  playbooksDelete: invoke<[id: string], PlaybookListItem[]>('apiary:playbooks-delete', tuple(isPlaybookId)),
  /** Pauses or resumes playbooks for one session, until Apiary quits. */
  playbooksSetPaused: invoke<[sessionId: SessionId, paused: boolean], void>('apiary:playbooks-set-paused', tuple(sessionIdArg, bool)),
  playbooksChanged: event<[]>('apiary:playbooks-changed'),
  /** The projects a playbook with none of its own applies in. */
  playbooksDefaultProjects: invoke<[], string[]>('apiary:playbooks-default-projects', tuple()),
  /** Replaces the default projects (trimmed, without repeats) and tells every window (`playbooksChanged`); the defaults after. */
  playbooksSetDefaultProjects: invoke<[projects: string[]], string[]>('apiary:playbooks-set-default-projects', tuple(arr(str))),
  /** For the chip: whether the session's running claude was given playbooks, and its project's enabled ones. `fresh` (the chip's Refresh) reads the folder's remote again rather than main's minute-old answer. */
  playbooksSessionInfo: invoke<[sessionId: SessionId, fresh: boolean], PlaybookSessionInfo>('apiary:playbooks-session-info', tuple(sessionIdArg, bool)),
  slackStatus: invoke<[], SlackStatus>('apiary:slack-status', tuple()),
  slackConfigure: invoke<[change: SlackConfigChange], SlackStatus>('apiary:slack-configure', tuple(isSlackConfigChange)),
  slackTest: invoke<[], SlackStatus>('apiary:slack-test', tuple()),
  slackChanged: event<[status: SlackStatus]>('apiary:slack-changed'),
  // Proactive Regent (`main/proactive/`): offers, goals and learned rules. `proactiveChanged` follows every change.
  proactiveState: invoke<[], ProactiveState>('apiary:proactive-state', tuple()),
  /** Answers an offer; resolves with a line when the answer changed nothing (already answered, unknown id), else null. */
  proactiveAnswer: invoke<[offerId: string, answer: OfferAnswer], string | null>('apiary:proactive-answer', tuple(isProactiveId, isOfferAnswer)),
  proactiveGoalAction: invoke<[goalId: string, action: GoalAction], void>('apiary:proactive-goal-action', tuple(isProactiveId, isGoalAction)),
  proactiveRuleAction: invoke<[ruleId: string, action: RuleAction], void>('apiary:proactive-rule-action', tuple(isProactiveId, isRuleAction)),
  proactiveUndo: invoke<[entryId: string], string>('apiary:proactive-undo', tuple(isProactiveId)),
  proactiveRunRoutine: invoke<[routineId: string], void>('apiary:proactive-run-routine', tuple(isProactiveId)),
  proactiveSetAgentToken: invoke<[token: string | null], void>('apiary:proactive-set-agent-token', tuple(isAgentTokenOrNull)),
  proactiveHistoryScan: invoke<[], HistorySuggestion[]>('apiary:proactive-history-scan', tuple()),
  proactiveHistoryCancel: invoke<[], void>('apiary:proactive-history-cancel', tuple()),
  proactiveHistoryKeep: invoke<[ids: string[]], void>('apiary:proactive-history-keep', tuple(isHistoryKeepIds)),
  proactiveChanged: event<[state: ProactiveState]>('apiary:proactive-changed'),
  privacyStatus: invoke<[], PrivacyStatus>('apiary:privacy-status', tuple()),
  privacyGrant: invoke<[feature: PrivacyFeature], void>('apiary:privacy-grant', tuple(isPrivacyFeature)),
  privacyRevoke: invoke<[feature: PrivacyFeature, alsoPurge: boolean], PurgeResult | null>('apiary:privacy-revoke', tuple(isPrivacyFeature, bool)),
  privacySetStrict: invoke<[strict: boolean], void>('apiary:privacy-set-strict', tuple(bool)),
  privacyPurge: invoke<[req: PurgeRequest], PurgeResult>('apiary:privacy-purge', tuple(isPurgeRequest)),
  privacyExport: invoke<[], string | null>('apiary:privacy-export', tuple()),
  privacyChanged: event<[status: PrivacyStatus]>('apiary:privacy-changed'),
} as const
