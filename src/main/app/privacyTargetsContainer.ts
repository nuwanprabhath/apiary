import { dialog } from 'electron'
import { dirname, join } from 'node:path'
import type { AppSettings } from '../settings'
import type { AppService } from '../appService'
import type { KnowledgeParts } from './knowledgeContainer'
import type { ContainerPaths } from './containerPaths'
import type { PrivacyParts, PrivacyWorkers } from './privacyContainer'
import type { ScheduleParts } from './scheduleContainer'
import type { ProactiveParts, ProactiveRuntime } from './proactiveContainer'
import { deleteRecentPosts, watchProactiveConsent } from '../proactive/proactiveRights'
import type { EscalationsParts } from './escalationsContainer'
import type { RegentRecordParts } from './regentRecordContainer'
import type { ResidentService } from '../residents/residentService'
import type { SlackBridge } from '../slack/slackBridge'
import type { SessionStore } from '../store/sessionStore'
import { ImageStore } from '../media/imageStore'
import { imagesNamedIn } from '../media/referencedImages'
import { clearHeapSnapshots } from '../exec/heapSnapshots'
import { ResidentSpace } from '../residents/residentSpace'
import { log } from '../log/logger'
import { isProviderId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { createRetentionSweeper, journalPurgeTarget, journalRetention, type TrimmableJournals } from '../privacy/retentionSweeper'
import { createPurgeService } from '../privacy/purgeService'
import { createExportService } from '../privacy/exportService'

/** What `withPrivacyTargets` reads off the finished container. */
export interface PrivacyTargetsHost {
  paths: ContainerPaths
  settingsService: { get(): AppSettings; onChange(fn: () => void): () => void }
  privacy: PrivacyParts
  service: AppService
  knowledge: KnowledgeParts
  residents: ResidentService
  schedules: ScheduleParts
  slack: SlackBridge
  proactive: ProactiveParts
  escalations: Pick<EscalationsParts, 'privacy'>
  regentRecord: Pick<RegentRecordParts, 'privacy'>
  proactiveRuntime: Pick<ProactiveRuntime, 'engine'>
}

function clearSessionMetadata(store: SessionStore): void {
  for (const s of store.allSessions()) {
    store.setCustomTitle(s.sessionId, null)
    if (s.note !== null) store.setNote(s.sessionId, null)
  }
}

/** The journals as the sweeper and the erase item trim them. A chat Apiary holds, or a terminal on it, is open. */
function trimmableJournals(c: PrivacyTargetsHost): TrimmableJournals {
  const { conversations } = c.service
  return {
    dir: c.paths.journalsDir,
    isOpen: (id) => {
      const state = c.service.chat.state(id)
      return (state !== null && state.status !== 'exited') || c.service.chat.terminalsOf(id).length > 0 || c.service.pty.has(id)
    },
    isLoading: (id) => conversations.isLoading(id),
    trim: async ({ id, provider }) => { if (isProviderId(provider)) await conversations.trim(id, provider) },
  }
}

/**
 * Builds the purge, export and retention sweeper over the container's own stores and hands them to
 * `privacy`. Pure: the sweeper's timer starts only from `privacy.startSweeper()` in `index.ts`.
 */
export function withPrivacyTargets<T extends PrivacyTargetsHost>(c: T, store: SessionStore): T {
  const { paths, knowledge, residents, schedules, slack, proactive } = c
  watchProactiveConsent({ settings: c.settingsService, service: proactive.service, engine: c.proactiveRuntime.engine })
  const images = new ImageStore({ dir: join(paths.userData, 'pasted-images') })
  const space = (id: string): ResidentSpace => new ResidentSpace(paths.residentsDir, id)
  const residentIds = (): string[] => c.settingsService.get().residents.map((r) => r.id)
  const journals = trimmableJournals(c)
  const reindex = (): Promise<void> => c.service.rebuildSearchIndex()
  const sweeper = createRetentionSweeper({
    settings: () => c.settingsService.get(),
    knowledge: knowledge.store,
    liveSessionIds: () => new Set(store.visibleSessions().map((s) => s.sessionId)),
    images,
    referencedImages: (since) => imagesNamedIn(store.visibleSessions().map((s) => s.filePath), since),
    scheduled: schedules.jobs,
    residentsDir: paths.residentsDir,
    residentPrograms: { pruneOlderThanDays: (days) => residents.programData.pruneOlderThanDays(days) },
    residentSpace: {
      pruneHistoryOlderThan: (id, cutoff) => residents.pruneHistoryOlderThan(id, cutoff) ?? space(id).pruneHistoryOlderThan(cutoff),
      removeOrphans: (dir, live, untouchedSince) => ResidentSpace.removeOrphans(dir, live, untouchedSince),
    },
    // The awaiting list lives in the Slack store; the bridge already drops entries older than a day on every poll.
    slackAwaiting: null,
    proactive: { compact: () => proactive.service.compactNow() },
    escalations: { pruneOlderThan: (cutoff) => c.escalations.privacy.pruneOlderThan(cutoff) },
    regentSessions: { pruneOlderThan: (cutoff) => c.regentRecord.privacy.pruneOlderThan(cutoff) },
    journals: journalRetention(journals, reindex),
    now: Date.now,
    setTimer: (fn, ms) => setTimeout(fn, ms).unref(),
    clearTimer: (t) => { clearTimeout(t as NodeJS.Timeout) },
  })
  const purge = createPurgeService({
    roots: [paths.userData, dirname(paths.dbPath)],
    slackPosts: async () => {
      await deleteRecentPosts({ offers: proactive.service.offers.all(), now: Date.now(), deletePost: (channel, ts) => slack.deletePost(channel, ts) })
    },
    targets: {
      proactiveData: { paths: [paths.proactiveFile, paths.proactiveActionsFile], run: async () => { proactive.service.forgetAll(); c.proactiveRuntime.engine.quiet() } },
      searchIndex: { paths: [join(dirname(paths.dbPath), 'search.db')], run: () => c.service.rebuildSearchIndex() },
      digests: { paths: [paths.knowledgeDbPath], run: () => knowledge.digester.reset() },
      logs: { paths: [join(paths.userData, 'logs'), paths.heapSnapshotsDir], run: async () => { log.clear(); await clearHeapSnapshots(paths.heapSnapshotsDir) } },
      residentHistory: {
        paths: [paths.residentsDir, paths.escalationsFile, paths.regentSessionsFile],
        run: async () => {
          c.escalations.privacy.clear()
          c.regentRecord.privacy.clear()
          for (const id of residentIds()) {
            await residents.clear(id)
            await residents.programData.erase(id).catch((e: unknown) => {
              log.warn('privacy', 'a resident program could not erase its data; its folder is removed instead', { resident: id, error: errorMessage(e) })
            })
            await space(id).clearNotesAndState(residents.programData.dirsOf(id))
          }
        },
      },
      slackMessages: { paths: [paths.slackFilesDir], run: async () => { slack.tasks.clearMessages(); slack.clearFiles() } },
      pastedImages: { paths: [join(paths.userData, 'pasted-images')], run: async () => { await images.clear() } },
      scheduledLogs: { paths: [join(paths.userData, 'scheduled')], run: async () => { schedules.jobs.clearLogs() } },
      sessionMetadata: { paths: [], run: async () => { clearSessionMetadata(store) } },
      providerJournals: journalPurgeTarget(journals, reindex),
    },
  })
  const exporter = createExportService({
    pickFolder: async () => {
      const result = await dialog.showOpenDialog({ title: 'Export my Apiary data', properties: ['openDirectory', 'createDirectory'] })
      return result.canceled ? null : result.filePaths[0] ?? null
    },
    now: Date.now,
    journals: paths.journalsDir,
    digests: () => knowledge.store.allTopics(),
    residents: () => residentIds().map((id) => ({
      id, history: () => space(id).loadHistory(), notes: () => space(id).notes(), waitingNotes: () => space(id).waitingNotes.list(), programData: () => residents.programData.exportOf(id),
    })),
    settings: () => c.settingsService.get(),
    proactive: () => proactive.service.exportable(),
    escalations: () => c.escalations.privacy.exportable(),
    regentSessions: () => c.regentRecord.privacy.exportable(),
  })
  const workers: PrivacyWorkers = { purge: (req) => purge.purge(req), export: () => exporter.export(), sweeper }
  c.privacy.attach(workers)
  return c
}
