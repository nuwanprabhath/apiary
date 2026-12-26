/**
 * A provider with no code in `src/`, put into the real services graph the way the conformance kits do it:
 * what journals, watches and offers a provider must ask its adapter, not know its name.
 */
import { ECHO } from '../fixtures/echoProvider'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { cleanProviderPrefs, DEFAULT_PROVIDER_PREFS } from '@shared/settings/providers'
import { createContainer } from '../../src/main/app/container'
import { containerPaths } from '../../src/main/app/containerPaths'
import { parseRuntimeEnv } from '../../src/main/app/env'
import { FRESH_CHOICES, type TestAdapters } from '../../src/main/app/providersContainer'
import { watchedDirs } from '../../src/main/app/agents'
import { createServices, type Services } from '../../src/main/app/servicesContainer'
import type { AgentProvider } from '../../src/main/providers/agent'
import type { ChatEngine, ProviderContext } from '../../src/main/providers/types'
import { memoryCipher } from '../fixtures/memoryCipher'
import { bareAgent } from '../fixtures/bareAgent'
import { testAdapters } from '../fixtures/testAdapters'

let dir: string
let services: Services | null = null

beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-provider-seam-'))) })
afterEach(async () => {
  await services?.service.dispose()
  services = null
  rmSync(dir, { recursive: true, force: true })
})

/** Says back what it is told, and keeps it in the journal it is given. */
function parrot({ journal, source }: ProviderContext): AgentProvider {
  const none = bareAgent()
  return {
    ...none,
    source, journal,
    id: ECHO,
    capabilities: PROVIDERS[ECHO].capabilities,
    chat: {
      open: () => { throw new Error('not used') },
      create: async ({ cwd }, sink) => {
        const sessionId = asSessionId(randomUUID())
        let state: ChatState = { ...emptyChatState(sessionId, ECHO), status: 'idle' }
        const become = (patch: Partial<ChatState>): void => { state = { ...state, ...patch, seq: state.seq + 1 }; sink.changed(state) }
        await journal.create({ sessionId, cwd, title: 'Parrot', startedAtMs: 1 })
        const engine: Partial<ChatEngine> = {
          sessionId, pid: null,
          get current() { return state },
          get running() { return state.status !== 'exited' },
          send: (text) => {
            const said = (role: 'user' | 'assistant') => ({ uuid: randomUUID(), role, timestampMs: 2, isSidechain: false, blocks: [{ type: 'text' as const, text }] })
            void journal.append(sessionId, [said('user'), said('assistant')]).then(() => { become({ lastTurn: { durationMs: 1, endedAt: 2 } }) })
          },
          stop: async () => { if (state.status !== 'exited') become({ status: 'exited' }) },
        }
        return engine as ChatEngine
      },
    },
  }
}

const build = (preview: boolean): Services => createServices({
  configRoot: join(dir, 'claude'), dbPath: join(dir, 'apiary.db'), homeDir: dir, autoImportAll: true,
  providers: {
    ...FRESH_CHOICES, preview,
    settings: () => ({ ...FRESH_CHOICES.settings(), providers: { ...DEFAULT_PROVIDER_PREFS, [ECHO]: { enabled: true, binary: null, defaultModel: null } } }),
  },
  testAdapters: testAdapters({ [ECHO]: parrot }),
})

describe('an adapter given by a test', () => {
  it('is off until it is switched on, and an entry of its own is kept', () => {
    expect(DEFAULT_PROVIDER_PREFS[ECHO]).toEqual({ enabled: false, binary: null, defaultModel: null })
    expect(cleanProviderPrefs({ echo: { enabled: true } }, () => true)[ECHO].enabled).toBe(true)
  })

  it('chats, is journalled, listed, watched and removed like a built-in one', async () => {
    services = build(true)
    const { service, store, providers } = services
    const journals = join(dir, 'journals', 'echo')
    expect(providers.state().providers.find((p) => p.id === ECHO)).toMatchObject({ enabled: true, readiness: 'checking', capabilities: { sessions: { import: true } } })
    expect(watchedDirs(providers, join(dir, 'claude'))).toContain(journals)

    const { sessionId } = await service.newSessionInFolder(dir, { provider: ECHO, surface: 'chat' })
    if (sessionId === null) throw new Error('No session')
    service.chat.send(sessionId, 'hello parrot')
    await vi.waitFor(() => { expect(service.chat.state(sessionId)?.lastTurn).not.toBeNull() })
    await service.refresh()
    const row = store.getSession(sessionId)
    expect(row).toMatchObject({ provider: ECHO, cwd: dir })
    expect(row?.filePath.startsWith(journals)).toBe(true)
    expect(JSON.stringify(await service.transcript(sessionId))).toContain('hello parrot')

    await service.chat.stop(sessionId)
    await service.removeSession(sessionId)
    // Cut to its head by the journal, as Antigravity's is, not deleted as a stranger's.
    expect(existsSync(row?.filePath ?? '')).toBe(true)
    expect(JSON.stringify(await service.transcript(sessionId))).not.toContain('hello parrot')
  })

  it('is refused in a packaged Apiary, whatever its environment says', async () => {
    // @ts-expect-error only `testAdapters` makes one, so `index.ts` has nothing to pass
    const plain: TestAdapters = { make: {} }
    expect(plain).toBeDefined()
    expect(() => build(false)).toThrow('Test adapters need the preview flag')

    const app = (packaged: boolean) => {
      const env = parseRuntimeEnv({ APIARY_HEADLESS: '1', APIARY_PREVIEW_PROVIDERS: '1' }, [], packaged)
      return createContainer(env, containerPaths(env, mkdtempSync(join(dir, 'user-')), () => join(dir, '.claude')), {
        vsCodePath: null, zshPromptShim: join(dir, 'zsh'), linkHelper: { browser: join(dir, 'apiary-browser'), token: 'test' }, dirname: dir,
        macSigned: false, isQuitting: () => false, homeDir: dir, host: 'test-host', appVersion: '0.0.0', resourcesDir: dir, cipher: memoryCipher(),
        testAdapters: testAdapters({ [ECHO]: parrot }),
      })
    }
    expect(() => app(true)).toThrow('Test adapters need the preview flag')
    const c = app(false)
    expect(c.service.providers.isSelectable(ECHO)).toBe(true)
    await c.service.dispose()
  })
})
