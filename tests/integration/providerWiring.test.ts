import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServices, type Services } from '../../src/main/app/servicesContainer'
import { CLAUDE_ONLY, watchedDirs } from '../../src/main/app/providersContainer'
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
  providers: { ...CLAUDE_ONLY, preview },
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

  it('watches Claude\'s folder and the journals of the released providers, on or off', () => {
    services = build()
    expect(watchedDirs(services.providers, join(dir, 'claude'))).toEqual([
      join(dir, 'claude', 'projects'), join(dir, 'journals', 'antigravity'),
    ])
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
