/** The app's real main-process graph (`createContainer`) over a temporary home, with the kits' stand-ins as the only programs. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import type { ChatState } from '@shared/domain/chat'
import type { ProviderId } from '@shared/domain/ids'
import { createContainer, type Container } from '../../src/main/app/container'
import { containerPaths } from '../../src/main/app/containerPaths'
import { parseRuntimeEnv } from '../../src/main/app/env'
import { memoryCipher } from '../fixtures/memoryCipher'
import { must } from '../fixtures/must'
import { testAdapters } from '../fixtures/testAdapters'
import type { InstalledFake, ProviderKit, Received } from './kit'

export type Start = Extract<Received, { kind: 'start' }>

export interface ConformanceWorld {
  /** Replaced by `restart`. */
  readonly c: Container
  /** The person's home folder. */
  home: string
  /** The folder sessions are started in. */
  work: string
  /** Every state each chat reached, oldest first, over restarts too. */
  states: ChatState[]
  fakeOf: (id: ProviderId) => InstalledFake
  /** Points a provider at `binary`, or at nothing. */
  use: (kit: ProviderKit, binary: string | null) => void
  /** Quits Apiary and starts it again on the same data. */
  restart: () => Promise<void>
  quit: () => Promise<void>
}

export function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

export const starts = (fake: InstalledFake): Start[] => fake.received().filter((r) => r.kind === 'start')
export const aliveOf = (fake: InstalledFake): number[] => starts(fake).map((r) => r.pid).filter(isAlive)

/** Apiary on the data in `dir`, as `index.ts` builds it, with no window. */
export function openApiary(dir: string, kits: readonly ProviderKit[]): Container {
  const claude = join(dir, '.claude')
  const env = parseRuntimeEnv({ APIARY_HEADLESS: '1', APIARY_PREVIEW_PROVIDERS: '1', APIARY_NO_PATH_PROVIDERS: '1', APIARY_CONFIG_ROOT: claude }, [], false)
  const paths = containerPaths(env, join(dir, 'userData'), () => claude)
  mkdirSync(paths.userData, { recursive: true })
  const make = Object.fromEntries(kits.flatMap((kit) => (kit.adapter === undefined ? [] : [[kit.id, kit.adapter]])))
  return createContainer(env, paths, {
    vsCodePath: null, zshPromptShim: join(dir, 'zsh'), linkHelper: { browser: join(dir, 'apiary-browser'), token: 'test' }, dirname: dir,
    macSigned: false, isQuitting: () => false,
    homeDir: dir, host: 'test-host', appVersion: '0.0.0', resourcesDir: join(import.meta.dirname, '../../resources'), cipher: memoryCipher(),
    testAdapters: testAdapters(make),
  })
}

/** Everything Apiary has written outside its databases. */
const writtenIn = (userData: string): string[] => readdirSync(userData, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && !/\.db(-wal|-shm)?$/.test(entry.name))
  .flatMap(({ parentPath, name }) => [join(parentPath, name), readFileSync(join(parentPath, name), 'utf8')])

/** Where a conversation has two ids, its program hears only its own, and only the database holds the pair. */
function expectIdsApart(c: Container, dir: string, fakes: ReadonlyMap<ProviderId, InstalledFake>): void {
  const store = c.service['store']
  const sessions = store.allSessions()
  for (const { sessionId, provider } of sessions) {
    const nativeId = store.nativeIds.nativeIdOf(sessionId)
    if (nativeId === sessionId || provider === 'unknown') continue
    expect(JSON.stringify(fakes.get(provider)?.received() ?? []), `what ${provider} was told`).not.toContain(sessionId)
    // Two agents may use one id: it is then the other session's name.
    if (sessions.some((s) => s.sessionId === nativeId)) continue
    expect(writtenIn(join(dir, 'userData')).filter((text) => text.includes(nativeId)), `what Apiary wrote of ${provider}`).toEqual([])
  }
}

export async function closeApiary(c: Container): Promise<void> {
  c.sessionWatcher.dispose()
  await c.chat.stopAll()
  await c.service.dispose()
  // A program with no `close` is not ended while it is looked at, and would write into the folder being removed.
  await Promise.all([...c.service.providers['looking'].values()].map((look) => look.done))
}

/**
 * Runs `test` in a world of its own, then holds every stand-in to what is always true: nothing refused, nothing left
 * running. `known`: every agent this Apiary has, where that is more than those switched on.
 */
export async function inWorld(kits: readonly ProviderKit[], test: (world: ConformanceWorld) => Promise<void>, known = kits): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-conformance-')))
  try {
    await inFolder(dir, kits, test, known)
  } finally {
    vi.unstubAllEnvs()
    // Also when the start or the quit failed: folders left behind have filled a disk.
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function inFolder(dir: string, kits: readonly ProviderKit[], test: (world: ConformanceWorld) => Promise<void>, known: readonly ProviderKit[]): Promise<void> {
  const work = join(dir, 'work')
  mkdirSync(work)
  mkdirSync(join(dir, '.claude', 'projects'), { recursive: true })
  vi.stubEnv('HOME', dir)
  // The same on every machine, and with nobody's profile to read.
  vi.stubEnv('SHELL', '/bin/sh')
  vi.stubEnv('APIARY_CONFIG_ROOT', join(dir, '.claude'))
  const fakes = new Map(kits.map((kit) => {
    const folder = join(dir, 'programs', kit.id)
    mkdirSync(folder, { recursive: true })
    return [kit.id, kit.install(folder)]
  }))
  const states: ChatState[] = []
  // A path that is not there: no test may find the real `claude` on this machine.
  const nowhere = join(dir, 'no-such-program')
  let running: Container | null = null
  const start = (): Container => {
    const c = openApiary(dir, known)
    c.service.setClaudeBin(c.settingsService.get().providers.claude.binary ?? nowhere)
    c.settingsService.onChange((settings) => { c.service.setClaudeBin(settings.providers.claude.binary ?? nowhere) })
    c.chat.onState((state) => { states.push(state) })
    c.sessionWatcher.start()
    running = c
    return c
  }
  const quit = async (): Promise<void> => {
    const c = running
    running = null
    if (c !== null) await closeApiary(c)
  }
  const world: ConformanceWorld = {
    get c() { return must(running, 'Apiary has quit') },
    home: dir, work, states,
    fakeOf: (id) => must(fakes.get(id), `no kit for ${id}`),
    use: (kit, binary) => {
      const { providers } = kit.settings(world.c.settingsService.get(), binary)
      world.c.settingsService.patch({ providers })
    },
    restart: async () => { await quit(); start() },
    quit,
  }
  try {
    start()
    for (const kit of kits) world.use(kit, world.fakeOf(kit.id).binary)
    await test(world)
    if (running !== null) expectIdsApart(running, dir, fakes)
    await quit()
    for (const [id, fake] of fakes) {
      expect(fake.complaints(), `what ${id}'s own program would refuse`).toEqual([])
      await expect.poll(() => aliveOf(fake), { message: `processes of ${id} left running` }).toEqual([])
    }
  } catch (error) {
    // What failed first is what to show, not a quit that then fails too.
    await quit().catch(() => {})
    throw error
  } finally {
    for (const fake of fakes.values()) for (const pid of aliveOf(fake)) process.kill(pid, 'SIGKILL')
  }
}
