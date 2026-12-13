import { constants } from 'node:fs'
import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'

export interface NodeLookupFs {
  executable(path: string): Promise<boolean>
  /** The file's text, or null when it cannot be read. */
  read(path: string): Promise<string | null>
  /** The directory's entries, or none when it cannot be read. */
  list(dir: string): Promise<string[]>
}

const realNodeLookupFs: NodeLookupFs = {
  executable: async (p) => (await ignoreErrorsAsync(async () => { await access(p, constants.X_OK); return true }, 'no executable node there')) ?? false,
  read: async (p) => (await ignoreErrorsAsync(() => readFile(p, 'utf8'), 'no such file')) ?? null,
  list: async (d) => (await ignoreErrorsAsync(() => readdir(d), 'no such directory')) ?? [],
}

type Version = [number, number, number]

function nvmVersionOf(name: string): Version | null {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(name)
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])]
}

function newestFirst(a: Version, b: Version): number {
  return b[0] - a[0] || b[1] - a[1] || b[2] - a[2]
}

/**
 * nvm's own choice of version: the newest installed one its default alias names ("20" or
 * "v20.19.6"), then the newest installed one. An alias naming another alias (`lts/*`, `node`)
 * is not followed: the newest version is what those name on almost every machine.
 */
async function nvmCandidates(dir: string, fs: NodeLookupFs): Promise<string[]> {
  const root = join(dir, 'versions', 'node')
  const versions = (await fs.list(root))
    .map((name) => ({ name, v: nvmVersionOf(name) }))
    .filter((e): e is { name: string; v: Version } => e.v !== null)
    .sort((a, b) => newestFirst(a.v, b.v))
    .map((e) => e.name)
  const alias = (await fs.read(join(dir, 'alias', 'default')))?.trim().replace(/^v/, '') ?? ''
  const named = alias === '' ? [] : versions.filter((name) => name === `v${alias}` || name.startsWith(`v${alias}.`))
  return [...named, ...versions.filter((name) => !named.includes(name))].map((name) => join(root, name, 'bin', 'node'))
}

/**
 * A node that a version manager or the system installed, for when the login shell finds none: a
 * shell profile that loads nvm only from `.bashrc` or `.zshrc` (which a login shell may not read)
 * still leaves the node it installed on disk. Version managers come before the system paths, as
 * they come first on the person's own PATH.
 */
export async function installedNode(home: string, env: NodeJS.ProcessEnv, fs: NodeLookupFs = realNodeLookupFs): Promise<string | null> {
  const fnmDirs = [env.FNM_DIR, join(home, '.local', 'share', 'fnm'), join(home, '.fnm'), join(home, 'Library', 'Application Support', 'fnm')]
  const candidates = [
    ...await nvmCandidates(env.NVM_DIR ?? join(home, '.nvm'), fs),
    ...fnmDirs.filter((d): d is string => d !== undefined && d !== '').map((d) => join(d, 'aliases', 'default', 'bin', 'node')),
    join(env.VOLTA_HOME ?? join(home, '.volta'), 'bin', 'node'),
    join(home, '.asdf', 'shims', 'node'),
    join(home, '.local', 'share', 'mise', 'shims', 'node'),
    '/usr/local/bin/node',
    '/opt/homebrew/bin/node',
    '/usr/bin/node',
  ]
  for (const path of candidates) {
    if (await fs.executable(path)) return path
  }
  return null
}
