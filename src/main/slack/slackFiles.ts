import { readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ensurePrivateDir, writePrivateBytes } from '../fs/atomicWrite'
import { log } from '../log/logger'
import { SlackApiError, describeSlackError, type SlackApi, type SlackFile } from './slackApi'

/** A file past this is not downloaded; Regent is told so instead. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024
/** As long as a finished task is kept: a thread's folder untouched for longer is removed. */
export const FILES_KEPT_MS = 7 * 24 * 60 * 60_000

/** A file on an owner's message, as handed on: where it was saved, or why it was not. */
export interface SlackAttachment {
  name: string
  mimetype: string
  size: number
  /** Null when it was not saved; `problem` says why. */
  path: string | null
  problem: string | null
}

const PRUNE_EVERY_MS = 60 * 60_000

/** Files listed as not saved, where no `SlackFiles` keeps them (a test's bridge). */
export function unsaved(files: readonly SlackFile[]): SlackAttachment[] {
  return files.map((f) => ({ name: f.name, mimetype: f.mimetype, size: f.size, path: null, problem: 'Files are not saved on this machine.' }))
}

/** A name safe as one path segment: no folders, no control or shell-awkward characters. */
export function safeFileName(name: string): string {
  const cleaned = basename(name.replace(/\\/g, '/')).replace(/[^\w.\- ]/g, '_').replace(/^[.\s]+/, '').trim().slice(-120)
  return cleaned === '' ? 'file' : cleaned
}

/**
 * The files attached to the owner's messages, downloaded with the bot token into one private folder
 * per thread (`<dir>/<thread>/<ts>-<name>`), so Regent's claude can read them: an image it reads
 * shows as a picture. Folders untouched for `FILES_KEPT_MS` are removed by `prune`.
 */
export class SlackFiles {
  private readonly dir: string
  private readonly api: SlackApi
  private readonly now: () => number
  private prunedAt = 0

  constructor(o: { dir: string; api: SlackApi; now: () => number }) {
    this.dir = o.dir
    this.api = o.api
    this.now = o.now
  }

  /** Every file of message `ts`, saved or with its reason; never throws. */
  async fetch(thread: string, ts: string, files: readonly SlackFile[]): Promise<SlackAttachment[]> {
    const out: SlackAttachment[] = []
    for (const [i, f] of files.entries()) {
      const base = { name: f.name, mimetype: f.mimetype, size: f.size }
      if (f.url === null) { out.push({ ...base, path: null, problem: 'Slack offers no download for it (a file from another service, or hidden).' }); continue }
      if (f.size > MAX_FILE_BYTES) { out.push({ ...base, path: null, problem: tooLarge(f.size) }); continue }
      try {
        const bytes = await this.api.download(f.url, MAX_FILE_BYTES)
        const folder = join(this.dir, safeFileName(thread))
        ensurePrivateDir(folder)
        const path = join(folder, `${safeFileName(ts)}-${String(i + 1)}-${safeFileName(f.name)}`)
        writePrivateBytes(path, bytes)
        out.push({ ...base, size: bytes.byteLength, path, problem: null })
      } catch (e) {
        const code = e instanceof SlackApiError ? e.code : 'other'
        if (code !== 'stopped') log.warn('slack', 'a file was not downloaded', { code })
        out.push({ ...base, path: null, problem: e instanceof SlackApiError && e.code === 'too_large' ? tooLarge(f.size) : describeSlackError(e) })
      }
    }
    return out
  }

  /** `prune`, at most once an hour: the bridge asks on every poll. */
  pruneIfDue(): void {
    if (this.now() - this.prunedAt < PRUNE_EVERY_MS) return
    this.prunedAt = this.now()
    const removed = this.prune()
    if (removed > 0) log.info('slack', 'removed old files', { count: removed })
  }

  /** Removes thread folders untouched for `FILES_KEPT_MS`; returns how many. */
  prune(): number {
    let removed = 0
    for (const name of this.entries()) {
      const path = join(this.dir, name)
      if (this.now() - statSync(path).mtimeMs < FILES_KEPT_MS) continue
      rmSync(path, { recursive: true, force: true })
      removed++
    }
    return removed
  }

  /** Every saved file (Settings → Privacy, purge Slack messages). */
  clear(): void {
    rmSync(this.dir, { recursive: true, force: true })
  }

  private entries(): string[] {
    try {
      return readdirSync(this.dir)
    } catch {
      return []
    }
  }
}

const tooLarge = (size: number): string =>
  `It is ${size > 0 ? `${String(Math.ceil(size / 1024 / 1024))} MB` : 'too large'}; Apiary takes files up to ${String(MAX_FILE_BYTES / 1024 / 1024)} MB.`
