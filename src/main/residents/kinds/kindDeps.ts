import type { ExecFn } from '../../exec/run'
import type { NodeProbe } from './nodeProbe'

/**
 * The files a kind writes and reads, injected so `kinds.ts` stays free of Node modules: the
 * renderer's component fake imports the kinds for their fields. `kindHost.ts` has the real ones.
 */
export interface KindFiles {
  /** A folder only its owner may enter, made with its parents. */
  ensureDir: (dir: string) => void
  /** A script for the user's shell, mode 0700, replaced whole. */
  writeExecutable: (file: string, text: string) => void
  /** Pretty JSON for another program to read, replaced atomically. */
  writeJson: (file: string, data: unknown) => void
  /** JSON only its owner may read (mode 0600), replaced atomically. */
  writePrivateJson: (file: string, data: unknown) => void
  /** Text only its owner may read (mode 0600), replaced atomically. */
  writePrivateText: (file: string, text: string) => void
  readText: (file: string) => string
}

/** What a kind needs from outside itself: where its bundled program is, whether the machine has its tools, its files. */
export interface KindDeps {
  /** A kind's bundled folder (`resources/residents/<kindId>`, dev or packaged). */
  resourceDir: (kindId: string) => string
  /** Runs a short command to see whether a tool exists and works (`file args`, in `cwd`). */
  exec: ExecFn
  /** The `PATH` its programs run under: Apiary's own plus where Homebrew puts `glab`. */
  searchPath: () => string
  files: KindFiles
  /** What a kind's shells get besides the account's environment: Regent's read-only GitLab token as `GITLAB_TOKEN`, unsealed per launch. Absent: nothing. */
  agentEnv?: () => Promise<Record<string, string>>
  /** Finds the `node` Regent's turn guard runs on (`NodeProbe`). Absent (the renderer fake, kinds' own tests): the hook runs a bare `node`. */
  node?: Pick<NodeProbe, 'refresh' | 'path'>
  /** Logs a warning under the `residents` scope; injected because the logger needs Node. Absent: dropped. */
  warn?: (message: string, fields: Record<string, string>) => void
}

const unwired = (): never => { throw new Error('Kind deps are not wired') }

/** For the renderer fake: the kinds' fields are real, nothing runs on the machine. */
export const UNWIRED_KIND_DEPS: KindDeps = {
  resourceDir: (kindId) => `resources/residents/${kindId}`,
  exec: () => Promise.reject(new Error('Kind deps are not wired')),
  searchPath: () => '',
  files: { ensureDir: unwired, writeExecutable: unwired, writeJson: unwired, writePrivateJson: unwired, writePrivateText: unwired, readText: unwired },
}
