import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROVIDER_IDS } from '@shared/domain/ids'
import { keepsOwnFiles } from '@shared/providers'
import type { ProviderAdapter } from '../../src/main/providers/types'
import { createServices, type Services } from '../../src/main/app/servicesContainer'
import { FRESH_CHOICES } from '../../src/main/app/providersContainer'
import { watchedDirs } from '../../src/main/app/agents'
import { loginShellInvocation } from '../../src/main/exec/loginShell'
import { watchSessions } from '../../src/main/app/watcherContainer'

const SESSION = '22222222-2222-4222-8222-222222222222'

let dir: string
let services: Services | null = null

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-provider-wiring-')) })
afterEach(async () => {
  await services?.service.dispose()
  services = null
  rmSync(dir, { recursive: true, force: true })
})

const build = (preview = false): Services => createServices({
  configRoot: join(dir, 'claude'), dbPath: join(dir, 'apiary.db'), homeDir: dir, autoImportAll: true,
  providers: { ...FRESH_CHOICES, preview },
})

function writeJournal(): void {
  const folder = join(dir, 'journals', 'antigravity', '-work')
  mkdirSync(folder, { recursive: true })
  const at = new Date(0).toISOString()
  writeFileSync(join(folder, `${SESSION}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'u1', sessionId: SESSION, cwd: dir, timestamp: at, message: { role: 'user', content: 'hello' } })}\n`)
}

describe('the providers in the services graph', () => {
  it('lists a journalled conversation as its provider\'s, with the provider off', async () => {
    writeJournal()
    services = build()
    await services.service.refresh()
    expect(services.store.getSession(SESSION)?.provider).toBe('antigravity')
    expect(services.providers.isEnabled('antigravity')).toBe(false)
  })

  it('watches Claude\'s folder and the journals of the providers that keep one, on or off', () => {
    services = build()
    expect(watchedDirs(services.providers, join(dir, 'claude'))).toEqual([
      join(dir, 'claude', 'projects'), join(dir, 'journals', 'antigravity'), join(dir, 'journals', 'codex'), join(dir, 'journals', 'opencode'),
    ])
  })

  it('an agent is said to keep its own files exactly when Apiary keeps no journal of it', () => {
    const { providers } = services = build()
    expect(PROVIDER_IDS.filter(keepsOwnFiles)).toEqual(PROVIDER_IDS.filter((id) => providers.get(id).journal === null))
  })

  it('hears a journal written after startup, once its provider can be switched on', async () => {
    mkdirSync(join(dir, 'claude', 'projects'), { recursive: true })
    services = build(true)
    const changed: string[] = []
    const watcher = watchSessions(watchedDirs(services.providers, join(dir, 'claude')), { refresh: () => Promise.resolve() }, (paths) => { changed.push(...paths) })
    watcher.start()
    try {
      await vi.waitFor(() => {
        writeJournal()
        expect(changed.some((p) => p.endsWith(`${SESSION}.jsonl`))).toBe(true)
      }, { timeout: 15_000, interval: 1500 })
    } finally {
      watcher.dispose()
    }
  })
})

describe('what an agent may not see', () => {
  it('is a rule every start can apply, for every agent', () => {
    services = build(true)
    const start = ({ id, env }: ProviderAdapter): string => loginShellInvocation({ bin: id, flags: [] }, { shell: '/bin/sh', envRules: env }).file
    expect(services.providers.all().map(start)).toEqual(PROVIDER_IDS.map(() => '/bin/sh'))
  })
})

describe('a program that has gone', () => {
  it('is not found once a terminal that should run it could not', async () => {
    mkdirSync(join(dir, 'work'), { recursive: true })
    services = createServices({
      configRoot: join(dir, 'claude'), dbPath: join(dir, 'apiary.db'), homeDir: dir, autoImportAll: true,
      providers: FRESH_CHOICES, claudeBin: join(dir, 'uninstalled', 'claude'),
    })
    const { service, providers } = services
    const claude = (): string | undefined => providers.state().providers[0]?.readiness
    expect(claude()).toBe('checking')
    const { ptyId } = await service.newSessionInFolder(join(dir, 'work'), {})
    if (ptyId === null) throw new Error('No terminal')
    await vi.waitFor(() => { expect(claude()).toBe('not-found') }, { timeout: 15_000 })
  })
})

describe('looking at the path set for claude', () => {
  const at = (claudeBin: string): Services => createServices({
    configRoot: join(dir, 'claude'), dbPath: join(dir, 'apiary.db'), homeDir: dir, autoImportAll: true,
    providers: FRESH_CHOICES, claudeBin,
  })
  const look = async (): Promise<unknown> => {
    await services?.providers.probe('claude')
    return services?.providers.state().providers[0]
  }

  it('says Not found with nothing there, or with a file that cannot be run', async () => {
    const path = join(dir, 'claude-bin')
    services = at(path)
    expect(await look()).toMatchObject({ readiness: 'not-found' })
    writeFileSync(path, 'echo 9.9.9')
    expect(await look()).toMatchObject({ readiness: 'not-found' })
  })

  it('says Ready with the version of the program at a path saved since', async () => {
    const path = join(dir, 'installed-claude')
    writeFileSync(path, '#!/bin/sh\necho "9.9.9 (Claude Code)"\n')
    chmodSync(path, 0o755)
    services = at(join(dir, 'nothing'))
    services.service.setClaudeBin(path)
    expect(await look()).toMatchObject({ readiness: 'ready', version: '9.9.9' })
  })
})
