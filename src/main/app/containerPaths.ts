import { join } from 'node:path'
import type { RuntimeEnv } from './env'

/** The on-disk locations that sit beside `userData`, in one place. */
export interface ContainerPaths {
  configRoot: string
  dbPath: string
  settingsFile: string
  sessionLayoutFile: string
  themesFile: string
  petsFile: string
  remoteHostsFile: string
  remotePairingFile: string
  remotePairingCodesFile: string
  libraryStateFile: string
  accountsFile: string
  /** One folder per added Claude account. */
  accountsDir: string
  /** Apiary's own copy of each non-Claude conversation (`main/providers/journal/`). */
  journalsDir: string
  /** The topic digests: costly to make, so a search rebuild leaves them be. */
  knowledgeDbPath: string
  /** One private folder per resident agent (`main/residents/residentSpace.ts`); the digester skips sessions run in it. */
  residentsDir: string
  /** Where the scheduled-message script, its job files and `apiary.pid` live (`main/schedule/scheduledJobs.ts`). */
  userData: string
  scheduledMessagesFile: string
  slackFile: string
  /** Proactive Regent's offers, goals, check-backs and activity (`main/proactive/proactiveStore.ts`). */
  proactiveFile: string
  /** What Regent did or was asked, with no text (`main/proactive/proactiveStore.ts`). */
  proactiveActionsFile: string
  /** The shell guard's settings and turn origin every investigation session launches with (`main/app/proactiveContainer.ts`). */
  investigationGuardDir: string
  /** The files on the owner's Slack messages, a folder per thread. */
  slackFilesDir: string
  playbooksFile: string
  /** Each running session's playbooks MCP config (0600, holds its token); emptied at startup. */
  playbookSessionsDir: string
  /** What worker sessions escalated to Regent (`main/escalations/escalationStore.ts`). */
  escalationsFile: string
  /** Regent's watches with no Slack task, and what became of the messages it sent (`main/desk/regentRecordStore.ts`). */
  regentSessionsFile: string
  /** The last heap snapshots saved from Settings → Diagnostics (`main/exec/heapSnapshots.ts`); each save replaces them. */
  heapSnapshotsDir: string
  /** The sessions mid-work when last looked (`main/continuity/`), resumed after an update. */
  workLogFile: string
  /** Why the last run quit, written before an update restarts Apiary (`main/continuity/`). */
  restartReasonFile: string
}

export function containerPaths(
  env: RuntimeEnv, userData: string, defaultConfigRoot: () => string,
): ContainerPaths {
  return {
    configRoot: env.configRoot ?? defaultConfigRoot(),
    dbPath: env.dbPath ?? join(userData, 'apiary.db'),
    settingsFile: join(userData, 'settings.json'),
    sessionLayoutFile: join(userData, 'session-layout.json'),
    themesFile: join(userData, 'themes.json'),
    petsFile: join(userData, 'pets.json'),
    remoteHostsFile: join(userData, 'remote-hosts.json'),
    remotePairingFile: join(userData, 'remote-pairing.json'),
    remotePairingCodesFile: join(userData, 'remote-pairing-codes.json'),
    libraryStateFile: join(userData, 'library-state.json'),
    accountsFile: join(userData, 'accounts.json'),
    accountsDir: join(userData, 'accounts'),
    journalsDir: join(userData, 'journals'),
    knowledgeDbPath: join(userData, 'knowledge.db'),
    residentsDir: join(userData, 'residents'),
    userData,
    scheduledMessagesFile: join(userData, 'scheduled-messages.json'),
    slackFile: join(userData, 'slack.json'),
    proactiveFile: join(userData, 'proactive.json'),
    proactiveActionsFile: join(userData, 'proactive-actions.json'),
    investigationGuardDir: join(userData, 'investigation-guard'),
    slackFilesDir: join(userData, 'slack-files'),
    playbooksFile: join(userData, 'playbooks.json'),
    playbookSessionsDir: join(userData, 'playbooks', 'sessions'),
    escalationsFile: join(userData, 'escalations.json'),
    regentSessionsFile: join(userData, 'regent-sessions.json'),
    heapSnapshotsDir: join(userData, 'heap-snapshots'),
    workLogFile: join(userData, 'interrupted-work.json'),
    restartReasonFile: join(userData, 'restart-reason.json'),
  }
}
