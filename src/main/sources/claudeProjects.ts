import { dirname, join } from 'node:path'
import { extractMeta, scanProjects, type ScanOptions } from '../scanner/sessionScanner'
import { encodeProjectDirName } from '../scanner/projectDirName'
import type { ProvidedMeta, SessionSource } from './sessionSource'

export type { SessionSource } from './sessionSource'

/** `<config root>/projects`, where Claude Code keeps one folder per project. */
export function projectsDir(configRoot: string): string {
  return join(configRoot, 'projects')
}

/** `<root>/<folder slug of cwd>/<session id>.jsonl`: Claude's layout, which a journal keeps too. */
export function sessionFileIn(root: string, cwd: string, sessionId: string): string {
  return join(root, encodeProjectDirName(cwd), `${sessionId}.jsonl`)
}

/**
 * `~/.claude/projects`, the layout Claude Code itself writes.
 */
export class ClaudeProjectsSource implements SessionSource {
  readonly id = 'claude' as const
  readonly watchDir: string

  constructor(configRoot: string) {
    this.watchDir = projectsDir(configRoot)
  }

  async scan(opts?: ScanOptions): Promise<ProvidedMeta[]> {
    const metas = await scanProjects(this.watchDir, opts)
    return metas.map((m) => ({ ...m, provider: this.id }))
  }

  async readMeta(path: string): Promise<ProvidedMeta | null> {
    return this.owns(path) ? { ...await extractMeta(path), provider: this.id } : null
  }

  owns(path: string): boolean {
    return dirname(dirname(path)) === this.watchDir && path.endsWith('.jsonl')
  }

  transcriptPathFor(cwd: string, sessionId: string): string {
    return sessionFileIn(this.watchDir, cwd, sessionId)
  }
}
