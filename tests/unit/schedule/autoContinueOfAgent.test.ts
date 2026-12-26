import { describe, expect, it } from 'vitest'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import { capabilitiesOf } from '@shared/providers'
import type { ProviderOptionsMap } from '@shared/settings/providerOptions'
import { createAutoContinue } from '../../../src/main/app/scheduleContainer'

const CLAUDE = asSessionId('11111111-1111-4111-8111-111111111111')
const OTHER = asSessionId('22222222-2222-4222-8222-222222222222')

type Settings = { transcriptChat: boolean; newSessionsInChat: boolean; autoContinue: boolean; providerOptions: ProviderOptionsMap }

/** Both sessions have a "continue" waiting; what `change` leaves waiting is what auto continue is still on for. */
async function leftWaiting(before: Partial<Settings>, after: Partial<Settings>, chatSettings: Record<string, Record<string, boolean>> = {}): Promise<string[]> {
  const base: Settings = { transcriptChat: false, newSessionsInChat: false, autoContinue: true, providerOptions: {} }
  let settings: Settings = { ...base, ...before }
  let heard: ((next: Settings, prev: Settings) => void) | null = null
  const waiting = new Set([CLAUDE, OTHER])
  createAutoContinue({
    schedules: { autoFor: () => undefined, autoSessions: () => [...waiting], setAuto: async () => undefined, cancelAuto: async (id: typeof CLAUDE) => { waiting.delete(id) } } as never,
    store: { providers: { providerOf: (id: string): ProviderId => (id === OTHER ? 'codex' : 'claude') } } as never, providers: { capabilities: capabilitiesOf },
    chat: { state: () => null, onState: () => () => {} },
    settings: { get: () => settings, onChange: (fn) => { heard = fn } },
    library: { snapshot: () => ({ state: { chatSettings } }), onChange: () => undefined },
  })
  const prev = settings
  settings = { ...settings, ...after }
  ;(heard as ((next: Settings, prev: Settings) => void) | null)?.(settings, prev)
  await new Promise((resolve) => { setImmediate(resolve) })
  return [...waiting]
}

describe('auto continue, agent by agent', () => {
  it('an agent told not to continue loses what waits, and the others keep theirs', async () => {
    expect(await leftWaiting({}, { providerOptions: { claude: { autoContinue: false } } })).toEqual([OTHER])
  })

  it('an agent told to continue keeps what waits when it goes off for all agents', async () => {
    expect(await leftWaiting({ providerOptions: { claude: { autoContinue: true } } }, { autoContinue: false })).toEqual([CLAUDE])
  })

  it('a chat\'s own choice wins over its agent\'s', async () => {
    expect(await leftWaiting({}, { providerOptions: { claude: { autoContinue: false } } }, { [CLAUDE]: { autoContinue: true } })).toEqual([CLAUDE, OTHER])
  })
})
