import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Worker, type WorkerOptions } from 'node:worker_threads'

/**
 * Every worker thread main has running, by name. A thread's heap is its own V8 isolate, which
 * `v8.getHeapStatistics()` on main never counts, so the memory sample asks each thread here.
 * Invalidated by a thread's `exit`, which removes it.
 */
const running = new Map<Worker, string>()

/** Starts a worker thread that the memory sample can see. */
export function startThread(name: string, path: string, options?: WorkerOptions): Worker {
  const worker = new Worker(path, options)
  running.set(worker, name)
  worker.once('exit', () => { running.delete(worker) })
  return worker
}

export interface ThreadHeap { name: string; usedBytes: number }

/** Each running thread's V8 heap in use; a thread that exits while asked is left out. */
export async function threadHeaps(): Promise<ThreadHeap[]> {
  const asked = [...running].map(async ([worker, name]) => {
    try { return { name, usedBytes: (await worker.getHeapStatistics()).used_heap_size } } catch { return null }
  })
  return (await Promise.all(asked)).filter((h): h is ThreadHeap => h !== null)
}

/**
 * Writes each running thread's heap snapshot into `dir` as `<name>.heapsnapshot` (`<name>-2…` for a
 * second thread of one name); returns the file names written. A thread that exits meanwhile is left out.
 */
export async function writeThreadSnapshots(dir: string): Promise<string[]> {
  const written: string[] = []
  const taken = new Map<string, number>()
  for (const [worker, name] of [...running]) {
    const n = (taken.get(name) ?? 0) + 1
    taken.set(name, n)
    const file = `${n === 1 ? name : `${name}-${String(n)}`}.heapsnapshot`
    try {
      await pipeline(await worker.getHeapSnapshot(), createWriteStream(join(dir, file)))
      written.push(file)
    } catch { continue }
  }
  return written
}
