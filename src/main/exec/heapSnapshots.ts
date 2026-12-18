import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeHeapSnapshot } from 'node:v8'
import type { HeapSnapshots } from '@shared/domain/log'
import { log } from '../log/logger'
import { writeThreadSnapshots } from './threads'

/**
 * Saves a heap snapshot of main and of each worker thread into `dir`, replacing the last ones:
 * a snapshot holds whatever text main had in memory, conversations included, so only one set is kept.
 * Main stops while its own snapshot is written (seconds for a large heap).
 */
export async function saveHeapSnapshots(dir: string): Promise<HeapSnapshots> {
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const started = Date.now()
  const main = 'main.heapsnapshot'
  writeHeapSnapshot(join(dir, main))
  const files = [main, ...await writeThreadSnapshots(dir)]
  log.info('memory', 'heap snapshots saved', { files: files.length, ms: Date.now() - started })
  return { dir, files }
}

/** Removes the saved snapshots, with the rest of the diagnostics. */
export async function clearHeapSnapshots(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}
