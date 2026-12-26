import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * The IPC contract's source, read whole. `src/shared/ipc/contract.ts` builds `IPC` by spreading one
 * object per area from `src/shared/ipc/contract/*.ts`, so a guard that reads only one of those files
 * sees part of the contract. The guard tests and `scripts/new.mjs` read the contract through here:
 * each sees every group, and a group added later (the providers' file, say) is seen once it exists.
 *
 * Plain on purpose: `scripts/new.mjs` imports this module too, and Node runs it without a loader (the
 * engines field pins a Node that strips types). So it uses no `__dirname`, no path aliases and no
 * import except `node:` built-ins; a relative import would need its extension.
 */

export const REPO = resolve(import.meta.dirname, '..', '..', '..')
export const CONTRACT_FILE = 'src/shared/ipc/contract.ts'
export const GROUP_DIR = 'src/shared/ipc/contract'

export interface ContractFile { rel: string, text: string }

/** Every group file, by name. `contract.ts` is not one of them. */
export function groupFiles(root: string = REPO): ContractFile[] {
  const dir = join(root, GROUP_DIR)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => ({ rel: `${GROUP_DIR}/${name}`, text: readFileSync(join(dir, name), 'utf8') }))
}

/** `contract.ts` first, then every group file. */
export function contractFiles(root: string = REPO): ContractFile[] {
  return [{ rel: CONTRACT_FILE, text: readFileSync(join(root, CONTRACT_FILE), 'utf8') }, ...groupFiles(root)]
}

/** The files as one text, one after another. */
export function contractText(files: ContractFile[] = contractFiles()): string {
  return files.map((file) => file.text).join('\n')
}

/** The area files among `files`: every file but `contract.ts`. */
export function areaFiles(files: ContractFile[]): ContractFile[] {
  return files.filter((file) => file.rel !== CONTRACT_FILE)
}

/** An area file's name without folder or extension: `app` for `contract/app.ts`. */
export function areaName(file: ContractFile): string {
  return file.rel.split('/').pop()?.replace(/\.ts$/, '') ?? ''
}

/**
 * `files` with `entry` added as the last entry of `group` (its file's `} as const`). Tests plant a
 * bad channel this way to prove a guard sees it wherever it is declared.
 */
export function plantEntry(files: ContractFile[], group: string, entry: string): ContractFile[] {
  const rel = `${GROUP_DIR}/${group}.ts`
  if (!files.some((file) => file.rel === rel)) throw new Error(`no contract group "${group}" (${rel})`)
  return files.map((file) => (file.rel === rel
    ? { ...file, text: file.text.replace('\n} as const\n', `\n  ${entry}\n} as const\n`) }
    : file))
}
