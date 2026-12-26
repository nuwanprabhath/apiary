/**
 * The IPC channels of sessions: the project tree, folders, git and worktrees, transcripts and
 * clipboard, and scheduled messages.
 */
import { invoke, send, event } from '../define'
import { str, num, bool, opt, nullable, arr, tuple } from '../guards'
import type { PtyId, SessionId, TerminalRef } from '../../domain/ids'
import {
  isWorktreeCreateRequest, type GitTarget, type CheckoutOutcome, type FolderWorktree, type GitStatus, type GitRefs,
  type MrState, type WorktreeCreateOptions, type WorktreeCreateRequest,
} from '../../domain/git'
import type { RepoWebLocation } from '../../mentions/repoWebLocation'
import type { ForgeRefDetails } from '../../domain/forgeRef'
import type { ProjectNode, DiscoveredSession, NotChecked, ResumeConflict, NewSessionInfo, TreeChange } from '../../domain/session'
import type { TranscriptFindResult, TranscriptPage } from '../../domain/transcript'
import type { BackgroundTaskModel, BackgroundTaskOutput } from '../../backgroundTasks'
import type { BrowseView } from '../../domain/folders'
import {
  isScheduleId, isScheduleRequest, type ScheduleDefault, type ScheduledMessage, type ScheduleRequest,
  type SchedulesState,
} from '../../domain/schedule'
import { sessionIdArg, ptyIdArg, terminalRefArg, gitTargetArg, sessionStartArg } from '../argGuards'
import type { SessionStart } from '../../domain/provider'

export const SESSIONS_IPC = {
  // Sessions and the project tree.
  refresh: invoke<[], void>('apiary:refresh', tuple()),
  tree: invoke<[], ProjectNode[]>('apiary:tree', tuple()),
  searchContent: invoke<[query: string], string[]>('apiary:search-content', tuple(str)),
  discovered: invoke<[], DiscoveredSession[]>('apiary:discovered', tuple()),
  importSessions: invoke<[sessionIds: SessionId[], autoImportProjects: string[]], void>(
    'apiary:import', tuple(arr(sessionIdArg), arr(str)),
  ),
  /** The messages on lines after `afterIndex`, for a transcript that holds everything up to it; the newest page with `earlierCursor` set after a burst.
   *  With `limit`, the next page after `afterIndex`, for a view reading forward through history. */
  transcriptAfter: invoke<[sessionId: SessionId, afterIndex: number, limit?: boolean], TranscriptPage>(
    'apiary:transcript-after', tuple(sessionIdArg, num, opt(bool))),
  /** Up to 50 line indexes of messages whose shown text contains `query` (any case), newest first,
   *  searching back from `before` (the end when null); `cursor` continues the search. Main reads the file. */
  transcriptFind: invoke<[sessionId: SessionId, query: string, before: number | null], TranscriptFindResult>(
    'apiary:transcript-find', tuple(sessionIdArg, str, nullable(num))),
  /** A page of the transcript, the newest without `beforeIndex`. `opened`: a person opened the session, so text only
   *  its agent has is loaded first; any other read answers what Apiary holds. */
  transcript: invoke<[sessionId: SessionId, beforeIndex?: number, opened?: boolean], TranscriptPage>(
    'apiary:transcript', tuple(sessionIdArg, opt(num), opt(bool))),
  /** The end of one background task's output, for the task popup. Main finds the file from the
   *  session's own transcript and reads it only inside Claude Code's task folder for that session. */
  backgroundTaskOutput: invoke<[sessionId: SessionId, taskId: string], BackgroundTaskOutput>('apiary:background-task-output', tuple(sessionIdArg, str)),
  /** The model and effort a background agent runs on, for the task popup. Main reads the agent's own
   *  transcript beside the session's file; the renderer names only the session and the task. */
  backgroundTaskModel: invoke<[sessionId: SessionId, taskId: string], BackgroundTaskModel>('apiary:background-task-model', tuple(sessionIdArg, str)),
  checkConflict: invoke<[sessionId: SessionId], ResumeConflict | null>('apiary:check-conflict', tuple(sessionIdArg)),
  /** The session's agent runs outside Apiary, or in one of its shell tabs, without saying which conversation it has open. */
  mayBeOpenElsewhere: invoke<[sessionId: SessionId], boolean>('apiary:may-be-open-elsewhere', tuple(sessionIdArg)),
  /** Refused while a program Apiary does not own has the session open, unless `anyway` (the conflict dialog's Open anyway). */
  resume: invoke<[sessionId: SessionId, ptyId: PtyId | null, anyway?: boolean], void>('apiary:resume', tuple(sessionIdArg, nullable(ptyIdArg), opt(bool))),
  renameSession: invoke<[sessionId: SessionId, title: string], void>('apiary:rename-session', tuple(sessionIdArg, str)),
  renameTerminalInClaude: send<[ptyId: PtyId, title: string]>(
    'apiary:rename-terminal-in-claude', tuple(ptyIdArg, str),
  ),
  /** Refused while the session runs. Null once removed; an answer when Apiary cannot tell whether it runs, and `anyway` was not said. */
  removeSession: invoke<[sessionId: SessionId, anyway?: boolean], NotChecked | null>('apiary:remove-session', tuple(sessionIdArg, opt(bool))),
  /** As `removeSession`. */
  moveSession: invoke<[sessionId: SessionId, targetProjectPath: string, anyway?: boolean], NotChecked | null>(
    'apiary:move-session', tuple(sessionIdArg, str, opt(bool)),
  ),
  newSessionInProject: invoke<[path: string, start?: SessionStart], NewSessionInfo>('apiary:new-session-in-project', tuple(str, sessionStartArg)),
  /** Asks for a folder with the native picker and starts a session there; null when cancelled. */
  newSessionInPickedFolder: invoke<[start?: SessionStart], NewSessionInfo | null>('apiary:new-session-in-picked-folder', tuple(sessionStartArg)),
  // The folder browser of a remote window (main/folders/folderBrowser.ts): the work machine holds the
  // position; the renderer passes an opaque id, a child's name or a crumb index, never a path (ADR-0001).
  folderBrowseOpen: invoke<[], BrowseView>('apiary:folder-browse-open', tuple()),
  folderBrowseEnter: invoke<[id: string, name: string], BrowseView>('apiary:folder-browse-enter', tuple(str, str)),
  folderBrowseUp: invoke<[id: string], BrowseView>('apiary:folder-browse-up', tuple(str)),
  folderBrowseCrumb: invoke<[id: string, index: number], BrowseView>('apiary:folder-browse-crumb', tuple(str, num)),
  folderBrowseClose: send<[id: string]>('apiary:folder-browse-close', tuple(str)),
  /** Starts a session in the browse's current folder, as the picker's answer does for `newSessionInPickedFolder`. */
  newSessionInBrowsedFolder: invoke<[id: string, start?: SessionStart], NewSessionInfo>('apiary:new-session-in-browsed-folder', tuple(str, sessionStartArg)),
  forkSession: invoke<[sessionId: SessionId], NewSessionInfo>('apiary:fork-session', tuple(sessionIdArg)),
  newSessionStarted: event<[info: NewSessionInfo]>('apiary:new-session-started'),
  treeChanged: event<[change?: TreeChange]>('apiary:tree-changed'),
  openImportDialog: event('apiary:open-import-dialog'),
  setSessionNote: invoke<[sessionId: SessionId, note: string], void>('apiary:set-session-note', tuple(sessionIdArg, str)),
  sessionNote: invoke<[sessionId: SessionId], string>('apiary:session-note', tuple(sessionIdArg)),
  searchRebuild: invoke<[], void>('apiary:search-rebuild', tuple()),
  searchStatus: invoke<[], { indexed: number; notes: number }>('apiary:search-status', tuple()),
  saveImage: invoke<[base64: string, mediaType: string], string>('apiary:save-image', tuple(str, str)),
  readImage: invoke<[path: string], { dataUrl: string } | null>('apiary:read-image', tuple(str)),
  vsCodeAvailable: invoke<[], boolean>('apiary:vscode-available', tuple()),
  openInVsCode: invoke<[terminal: TerminalRef], void>('apiary:open-in-vscode', tuple(terminalRefArg)),
  /** Opens a file a transcript mentions, named as written; main resolves it inside the session's folder. */
  openMentionedFile: invoke<[terminal: TerminalRef, mention: string], void>('apiary:open-mentioned-file', tuple(terminalRefArg, str)),
  copyToClipboard: invoke<[text: string], void>('apiary:copy-to-clipboard', tuple(str)),
  /** A formatted copy: `html` for an app that keeps formatting and links, `text` for one that does not. */
  copyRichToClipboard: invoke<[html: string, text: string], void>('apiary:copy-rich-to-clipboard', tuple(str, str)),
  /** Opens a link a terminal's program asked to open (`ptyLink`) in this machine's browser; only http and https
   *  are opened. In a remote window the home machine opens it, and relays its sign-in callback (`main/remote/linkBridge.ts`). */
  openTerminalLink: invoke<[url: string], void>('apiary:open-terminal-link', tuple(str)),

  // Git.
  gitStatus: invoke<[terminal: TerminalRef], GitStatus | null>('apiary:git-status', tuple(terminalRefArg)),
  gitListRefs: invoke<[target: GitTarget], GitRefs>('apiary:git-list-refs', tuple(gitTargetArg)),
  gitlabMrRefStatus: invoke<[terminal: TerminalRef, iids: number[]], Record<number, MrState | null>>('apiary:gitlab-mr-ref-status', tuple(terminalRefArg, arr(num))),
  repoWebLocation: invoke<[terminal: TerminalRef], RepoWebLocation | null>('apiary:repo-web-location', tuple(terminalRefArg)),
  gitCheckoutBranch: invoke<[target: GitTarget, name: string], CheckoutOutcome>(
    'apiary:git-checkout-branch', tuple(gitTargetArg, str),
  ),
  /** Checks `branch` out here after moving the worktree that has it to `otherTo` (the conflict
   *  dialog's "switch that worktree to…"). Both worktrees are derived by main from git. */
  gitCheckoutBranchMovingOther: invoke<[target: GitTarget, branch: string, otherTo: string], void>(
    'apiary:git-checkout-branch-moving-other', tuple(gitTargetArg, str, str),
  ),
  gitPullWorktree: invoke<[target: GitTarget, branch: string], { path: string; commits: number }>(
    'apiary:git-pull-worktree', tuple(gitTargetArg, str),
  ),
  newSessionInWorktree: invoke<[target: GitTarget, branch: string, start?: SessionStart], NewSessionInfo>(
    'apiary:new-session-in-worktree', tuple(gitTargetArg, str, sessionStartArg),
  ),
  gitCheckoutRemote: invoke<[target: GitTarget, remoteRef: string, localName: string], void>(
    'apiary:git-checkout-remote', tuple(gitTargetArg, str, str),
  ),
  gitCheckoutDetached: invoke<[target: GitTarget, ref: string], void>(
    'apiary:git-checkout-detached', tuple(gitTargetArg, str),
  ),
  gitCreateBranch: invoke<[target: GitTarget, name: string, from?: string], void>(
    'apiary:git-create-branch', tuple(gitTargetArg, str, opt(str)),
  ),
  gitPull: invoke<[terminal: TerminalRef], { commits: number }>('apiary:git-pull', tuple(terminalRefArg)),
  gitUpdateBranch: invoke<[target: GitTarget, branch: string], { commits: number }>(
    'apiary:git-update-branch', tuple(gitTargetArg, str),
  ),
  gitPullFolder: invoke<[path: string], { commits: number }>('apiary:git-pull-folder', tuple(str)),
  listWorktrees: invoke<[path: string], FolderWorktree[]>('apiary:list-worktrees', tuple(str)),
  /** What an issue or merge request link's hover card shows, read through `glab`/`gh`; null when the URL is none or it cannot be read. */
  forgeRefDetails: invoke<[url: string], ForgeRefDetails | null>('apiary:forge-ref-details', tuple(str)),
  /** Branches and naming facts for the "New worktree" dialog on a sidebar folder. */
  worktreeCreateOptions: invoke<[path: string], WorktreeCreateOptions>('apiary:worktree-create-options', tuple(str)),
  /** Creates `<main>.worktrees/<name>` on the chosen branch, then starts a Claude session in it. */
  worktreeCreate: invoke<[path: string, request: WorktreeCreateRequest, start?: SessionStart], NewSessionInfo>(
    'apiary:worktree-create', tuple(str, isWorktreeCreateRequest, sessionStartArg),
  ),
  gitPush: invoke<[terminal: TerminalRef], { commits: number; published: boolean }>(
    'apiary:git-push', tuple(terminalRefArg),
  ),
  gitMerge: invoke<[target: GitTarget, ref: string], void>('apiary:git-merge', tuple(gitTargetArg, str)),
  gitFetch: invoke<[terminal: TerminalRef], void>('apiary:git-fetch', tuple(terminalRefArg)),
  mrStatusesInvalidated: event('apiary:mr-statuses-invalidated'),

  // Scheduled messages (`main/schedule/`): main owns them and sends them, Apiary open or closed.
  // `scheduleChanged` follows every change: a set, a cancel, a send, a notice.
  /** Every schedule and notice, or one session's (null: all). */
  scheduleList: invoke<[sessionId: SessionId | null], SchedulesState>('apiary:schedule-list', tuple(nullable(sessionIdArg))),
  /** Creates (`id` null) or replaces a schedule; main checks the text, the time and the session. */
  scheduleSet: invoke<[request: ScheduleRequest], ScheduledMessage>('apiary:schedule-set', tuple(isScheduleRequest)),
  /** Cancels a schedule, or dismisses its notice. */
  scheduleCancel: invoke<[id: string], void>('apiary:schedule-cancel', tuple(isScheduleId)),
  scheduleSendNow: invoke<[id: string], void>('apiary:schedule-send-now', tuple(isScheduleId)),
  /** The time the popup suggests for a session, and where it came from. */
  scheduleDefault: invoke<[sessionId: SessionId], ScheduleDefault>('apiary:schedule-default', tuple(sessionIdArg)),
  scheduleChanged: event<[state: SchedulesState]>('apiary:schedule-changed'),
} as const
