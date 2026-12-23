/**
 * Local preload-only APIs, not exposed over IPC: what only the window's own process can answer
 * (`webFrame`, its own memory). They access Electron's APIs directly.
 */
import { webFrame } from 'electron'
import type { WindowMemory } from '@shared/domain/log'

export const localApis = {
  spellingCheck: (word: string): { misspelled: boolean; suggestions: string[] } => {
    const misspelled = webFrame.isWordMisspelled(word)
    const suggestions = misspelled ? webFrame.getWordSuggestions(word) : []
    return { misspelled, suggestions }
  },
  windowMemory: async (): Promise<WindowMemory> => {
    const heap = process.getHeapStatistics()
    const page = process.getBlinkMemoryInfo()
    const own = await process.getProcessMemoryInfo().then((info) => info.private, () => null)
    return {
      pid: process.pid, privateKb: own,
      heapUsedKb: heap.usedHeapSize, heapHeldKb: heap.totalPhysicalSize,
      pageUsedKb: page.allocated, pageHeldKb: page.total,
    }
  },
}
