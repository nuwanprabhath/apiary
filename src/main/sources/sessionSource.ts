import type { ProviderId } from '@shared/domain/ids'
import type { SessionMeta } from '@shared/types'
import type { ScanOptions } from '../scanner/sessionScanner'

/** A `SessionMeta` with its provider, which the source stamps, never the file. */
export type ProvidedMeta = SessionMeta & { provider: ProviderId }

/** A place one provider's sessions live, as JSONL files the scanner reads. */
export interface SessionSource {
  readonly id: ProviderId
  /** Watched one level deep for `<uuid>.jsonl`. */
  readonly watchDir: string
  scan(opts?: ScanOptions): Promise<ProvidedMeta[]>
  /** One changed file; null when it is not a session of this source. */
  readMeta(path: string): Promise<ProvidedMeta | null>
  owns(path: string): boolean
  /** Where this source keeps the transcript for `sessionId` under `cwd`, for callers (a session move) that place a file. */
  transcriptPathFor(cwd: string, sessionId: string): string
}
