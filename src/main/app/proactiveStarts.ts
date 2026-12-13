import type { WorktreeCreateRequest } from '@shared/domain/git'
import type { Investigations } from '../proactive/investigations'
import { startInvestigation, type InvestigationDriver } from '../proactive/investigations'
import { frontWindow } from './residentsContainer'
import type { InvestigationStarter } from './proactiveAdapters'
import { frontTabOf } from './proactiveProbes'
import type { ProactiveParts } from './proactiveContainer'

/** What `createContainer` needs of the proactive parts before they can be built (the services ask it when a claude starts). */
export function lateProactive(): { set(parts: ProactiveParts): void; investigations(): Investigations } {
  let parts: ProactiveParts | null = null
  return {
    set: (p) => { parts = p },
    investigations: () => {
      if (parts === null) throw new Error('Proactive parts are not built yet.')
      return parts.investigations
    },
  }
}

/** Starts an approved "investigate" offer as a read-only investigation session, marked for the offer. */
export function investigationStarter(driver: InvestigationDriver, investigations: Investigations): InvestigationStarter {
  return {
    startInvestigation: (a: { folderId: string; worktree: WorktreeCreateRequest | undefined; message: string; offerId: string }) =>
      startInvestigation(driver, investigations, a, { id: a.offerId }),
  }
}

/** The session the front window's front tab shows, or null. */
export function frontSessionOf(
  tabMover: Parameters<typeof frontWindow>[0],
  windows: { windowNumberFor(webContentsId: number): number | null },
  layouts: { snapshot(): { windows: { number: number; layout?: { panes: { activeTab: string | null }[] } }[] } },
): string | null {
  const front = frontWindow(tabMover)
  const number = front === null ? null : windows.windowNumberFor(front.id)
  return frontTabOf(layouts.snapshot().windows.find((w) => w.number === number)?.layout)
}
