/**
 * The files OpenCode v2.6.7 would read for a folder, the one that counts least first: as its
 * `core/src/config/discovery.ts` and `core/src/config.ts` find them. Only their permission rules are kept.
 *
 * Nobody here can see what an organisation sends to a signed-in OpenCode, a macOS profile, or what a plugin does:
 * Settings says so.
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { readAgentFile, readConfigRules, type LayerRules } from './configRules'
import type { ConfigVariables } from './configVariables'
import type { PersonsConfig } from './rules'

const CONFIG_NAMES = ['opencode.json', 'opencode.jsonc']
/** Where agents are in a configuration folder, in OpenCode's order, and whether their folders are looked into. */
const AGENT_FOLDERS = [{ names: ['agent', 'agents'], deep: true }, { names: ['mode', 'modes'], deep: false }]
const NEVER_READ = ['node_modules', '.git', '.venv', 'venv', '__pycache__']
/** Far more than anyone writes: past these a folder is not what it looks like. */
const MAX_CONFIG_BYTES = 1024 * 1024
const MAX_AGENT_FILES = 500

/** Ends the reading: `message` is the place, never what is in it. */
class Unreadable extends Error {}

const isAbsent = (e: unknown): boolean => e instanceof Error && 'code' in e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')

/** Null when there is nothing at `path`. */
async function ifThere<T>(path: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (e) {
    if (isAbsent(e)) return null
    throw e instanceof Unreadable ? e : new Unreadable(path)
  }
}

async function readLayerFile(path: string, read: (text: string) => LayerRules | null): Promise<LayerRules[]> {
  const layer = await ifThere(path, async () => {
    const about = await stat(path)
    const rules = about.isFile() && about.size <= MAX_CONFIG_BYTES ? read(await readFile(path, 'utf8')) : null
    if (rules === null) throw new Unreadable(path)
    return rules
  })
  return layer === null ? [] : [layer]
}

/** The markdown files under `folder`, links followed. */
async function markdownIn(folder: string, deep: boolean, inside: readonly string[] = []): Promise<string[]> {
  const entries = await ifThere(folder, async () => {
    const real = await realpath(folder)
    // A link back to a folder around it would never end.
    return inside.includes(real) ? null : { real, names: await readdir(folder) }
  })
  if (entries === null) return []
  const found: string[] = []
  for (const name of entries.names) {
    const path = join(folder, name)
    const about = NEVER_READ.includes(name) ? null : await ifThere(path, () => stat(path))
    if (about?.isDirectory() === true && deep) found.push(...await markdownIn(path, deep, [...inside, entries.real]))
    if (about?.isFile() === true && /\.md$/i.test(name)) found.push(path)
    if (found.length > MAX_AGENT_FILES) throw new Unreadable(folder)
  }
  return found
}

/** A configuration folder: its two files, then its agents. */
async function readFolder(folder: string): Promise<LayerRules[]> {
  const layers: LayerRules[] = []
  for (const name of CONFIG_NAMES) layers.push(...await readLayerFile(join(folder, name), readConfigRules))
  for (const { names, deep } of AGENT_FOLDERS) {
    const files = await Promise.all(names.map((name) => markdownIn(join(folder, name), deep)))
    for (const path of files.flat().sort()) {
      const name = path.slice(folder.length + 1).replace(/^[^/]+\//, '').replace(/\.md$/, '')
      // An empty file is no agent.
      layers.push(...await readLayerFile(path, (text) => (text === '' ? { all: [], byAgent: new Map() } : readAgentFile(text, name))))
    }
  }
  return layers
}

/** The real path, or the path as it is where there is nothing yet. */
const realOr = async (path: string): Promise<string> => await ifThere(path, () => realpath(path)) ?? resolve(path)

const foldersAbove = (folder: string): string[] => (dirname(folder) === folder ? [folder] : [folder, ...foldersAbove(dirname(folder))])

/** The project's own, without those in `everywhere`: files beside the work, from the outermost folder in, then every `.opencode` folder. */
async function readProject(cwd: string, everywhere: readonly string[]): Promise<LayerRules[]> {
  const shared = await Promise.all(everywhere.map(realOr))
  const isShared = async (path: string): Promise<boolean> => shared.includes(await realOr(path))
  const folders = await isShared(cwd) ? [cwd] : foldersAbove(cwd).reverse()
  const layers: LayerRules[] = []
  for (const path of folders.flatMap((folder) => CONFIG_NAMES.map((name) => join(folder, name)))) {
    if (!await isShared(path)) layers.push(...await readLayerFile(path, readConfigRules))
  }
  for (const folder of folders.map((f) => join(f, '.opencode'))) {
    if (!await isShared(folder)) layers.push(...await readFolder(folder))
  }
  return layers
}

export interface ConfigPlaces {
  /** The session's folder. */
  cwd: string
  /** What the person's login shell sets. */
  variables: ConfigVariables
  /** The folder an administrator fills. */
  system: string
}

/** Where OpenCode looks for an administrator's settings; no variable moves it. */
export const systemConfigFolder = (platform: NodeJS.Platform): string => (platform === 'darwin' ? '/Library/Application Support/opencode' : '/etc/opencode')

export async function readPersonsConfig({ cwd, variables, system }: ConfigPlaces): Promise<PersonsConfig> {
  const { home, configHome, configDir, configFile, content, projectOff } = variables
  const global = resolve(cwd, configDir ?? join(configHome ?? join(home, '.config'), 'opencode'))
  try {
    // OpenCode is trying out settings of a person's for one project here, and only it knows which folder is whose.
    const projects = join(global, 'project')
    if ((await ifThere(projects, () => readdir(projects)) ?? []).length > 0) throw new Unreadable(projects)
    const layers = await readFolder(global)
    if (configFile !== null) layers.push(...await readLayerFile(resolve(cwd, configFile), readConfigRules))
    if (!projectOff) layers.push(...await readProject(cwd, [global, system].flatMap((f) => [f, ...CONFIG_NAMES.map((name) => join(f, name))])))
    return { kind: 'read', layers, managed: await readFolder(system), variable: content }
  } catch (e) {
    if (e instanceof Unreadable) return { kind: 'unreadable', where: e.message }
    throw e
  }
}
