import { getHeapStatistics } from 'node:v8'
import { app } from 'electron'
import { MemoryWatch } from '../exec/memoryWatch'
import { threadHeaps } from '../exec/threads'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import { ProcessIsolationService } from '../exec/processIsolation'
import { createExec } from '../exec/run'

/** Keeping a memory kill to one process: isolation for every long-lived child, and the watch that warns before a kill. */
export interface MemoryParts {
  /** `index.ts` runs `probe()` once at startup; until it answers, children start as before. */
  isolation: ProcessIsolationService
  /** Started and stopped with the background work. */
  watch: MemoryWatch
}

export function createMemory(platform: NodeJS.Platform = process.platform): MemoryParts {
  const exec = createExec({ scope: 'process', timeoutMs: 5000 })
  const isolation = new ProcessIsolationService({ platform, exec, setOomScore: platform === 'linux' ? (pid, score) => exec('choom', ['-p', String(pid), '-n', String(score)], '/') : null })
  const watch = new MemoryWatch({
    platform,
    live: () => isolation.live(),
    exec,
    apiaryKb: () => app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0),
    heap: getHeapStatistics,
    externalBytes: () => process.memoryUsage().external,
    threadHeaps,
    privateKb: async () => (await ignoreErrorsAsync(() => process.getProcessMemoryInfo(), 'a sample without it still says the rest'))?.private ?? null,
    windowKb: () => app.getAppMetrics().filter((m) => m.type === 'Tab').map((m) => ({ pid: m.pid, kb: m.memory.workingSetSize })),
  })
  return { isolation, watch }
}
