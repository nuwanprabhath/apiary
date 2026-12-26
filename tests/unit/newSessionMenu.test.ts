import { describe, expect, it, vi } from 'vitest'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import type { ProviderReadiness, ProvidersState } from '@shared/domain/provider'
import { capabilitiesOf } from '@shared/providers'
import type { ProviderOptionsMap } from '@shared/settings/providerOptions'
import { newSessionItem } from '../../src/main/app/newSessionMenu'

const agents = (on: Partial<Record<ProviderId, ProviderReadiness>>, defaultProvider: ProviderId = 'claude'): ProvidersState => ({
  defaultProvider,
  providers: PROVIDER_IDS.map((id) => ({ id, enabled: on[id] !== undefined, readiness: on[id] ?? 'off', version: null, capabilities: capabilitiesOf(id), models: null })),
})
interface Item { id?: string; label?: string; accelerator?: string; submenu?: Item[]; click?: () => void }
const item = (state: ProvidersState, start = vi.fn(), options: ProviderOptionsMap = {}): Item => newSessionItem(state, options, start) as Item

describe('File > New Session in Folder', () => {
  it('starts straight away while one agent can start, whichever others are on', () => {
    const start = vi.fn()
    for (const state of [agents({ claude: 'ready' }), agents({ claude: 'ready', antigravity: 'not-found' })]) {
      const only = item(state, start)
      expect(only).toMatchObject({ id: 'new-session-in-folder', label: 'New Session in Folder...', accelerator: 'CmdOrCtrl+Shift+N' })
      expect(only.submenu).toBeUndefined()
      only.click?.()
    }
    expect(start.mock.calls).toEqual([['claude'], ['claude']])
  })

  it('names each agent that can start, the default first with the shortcut', () => {
    const start = vi.fn()
    const choice = item(agents({ claude: 'signed-out', antigravity: 'ready' }, 'antigravity'), start)
    expect(choice.label).toBe('New Session in Folder')
    expect(choice.submenu?.map((i) => [i.label, i.accelerator])).toEqual([['Antigravity...', 'CmdOrCtrl+Shift+N'], ['Claude...', undefined]])
    choice.submenu?.[1]?.click?.()
    expect(start).toHaveBeenCalledWith('claude')
  })

  it('says which is a preview', () => {
    expect(item(agents({ claude: 'ready', codex: 'ready' })).submenu?.map((i) => i.label)).toEqual(['Claude...', 'Codex (Preview)...'])
  })

  it('leaves out one hidden from the start menus', () => {
    const start = vi.fn()
    const only = item(agents({ claude: 'ready', antigravity: 'ready' }, 'antigravity'), start, { claude: { showInStartMenus: false } })
    expect(only.submenu).toBeUndefined()
    only.click?.()
    expect(start).toHaveBeenCalledWith('antigravity')
  })

  it('falls back to the default agent when none can start, so the reason is shown', () => {
    const start = vi.fn()
    item(agents({ claude: 'not-found' }), start).click?.()
    expect(start).toHaveBeenCalledWith('claude')
  })
})
