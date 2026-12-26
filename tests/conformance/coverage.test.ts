/** Holds the suite to the capability table: each capability has a case that changes with it, and nothing is quietly let off. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProviderCapabilities } from '@shared/domain/provider'
import { isProviderId, PROVIDER_IDS } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { echoKit } from '../providers/echo/kit'
import { KITS } from './kits'
import { CASES } from './cases'
import { BESIDE_CASES } from './cases/beside'
import { PAIR_CASES } from './cases/pairs'
import { GAPS, gate, type Capability, type ConformanceCase } from './gate'
import type { ProviderKit } from './kit'
import { ringOf } from './ring'

const NOTHING: ProviderCapabilities = {
  terminal: { fork: false, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
  chat: {
    fork: false, sendNow: false, permissionModes: [], efforts: [], models: false,
    mcpCard: false, aside: false, login: false, playbooks: false, reload: false,
  },
  sessions: { import: false, move: false, schedule: 'never', changeSurface: false },
  accounts: { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false },
  policy: 'none',
  residents: false,
}
const terminal = (on: Partial<NonNullable<ProviderCapabilities['terminal']>>) => ({ terminal: { ...NOTHING.terminal, ...on } as ProviderCapabilities['terminal'] })
const chat = (on: Partial<NonNullable<ProviderCapabilities['chat']>>) => ({ chat: { ...NOTHING.chat, ...on } as ProviderCapabilities['chat'] })
const sessions = (on: Partial<ProviderCapabilities['sessions']>) => ({ sessions: { ...NOTHING.sessions, ...on } })
const accounts = (on: Partial<ProviderCapabilities['accounts']>) => ({ accounts: { ...NOTHING.accounts, ...on } })

/** `NOTHING` with one thing changed. A new capability does not compile until it is here. */
const CHANGED: Record<Capability, Partial<ProviderCapabilities>> = {
  terminal: { terminal: null },
  'terminal.fork': terminal({ fork: true }),
  'terminal.playbooks': terminal({ playbooks: true }),
  'terminal.suspendGuard': terminal({ suspendGuard: true }),
  'terminal.renameCommand': terminal({ renameCommand: true }),
  'terminal.readsTypedInput': terminal({ readsTypedInput: true }),
  'terminal.modelCommand': terminal({ modelCommand: ['default'] }),
  chat: { chat: null },
  'chat.fork': chat({ fork: true }),
  'chat.sendNow': chat({ sendNow: true }),
  'chat.permissionModes': chat({ permissionModes: ['plan'] }),
  'chat.efforts': chat({ efforts: [{ id: 'high', label: 'High' }] }),
  'chat.models': chat({ models: true }),
  'chat.mcpCard': chat({ mcpCard: true }),
  'chat.aside': chat({ aside: true }),
  'chat.login': chat({ login: true }),
  'chat.playbooks': chat({ playbooks: true }),
  'chat.reload': chat({ reload: true }),
  'sessions.import': sessions({ import: true }),
  'sessions.move': sessions({ move: true }),
  'sessions.schedule': sessions({ schedule: 'while-open' }),
  'sessions.changeSurface': sessions({ changeSurface: true }),
  'accounts.customConfigDir': accounts({ customConfigDir: true }),
  'accounts.signInToken': accounts({ signInToken: true }),
  'accounts.usageMeter': accounts({ usageMeter: true }),
  'accounts.limitReset': accounts({ limitReset: true }),
  policy: { policy: 'enforced' },
  residents: { residents: true },
}
/** The suite talks to a provider through its chat, so one without a chat needs cases of its own first. */
const EVERY_CASE_NEEDS: Capability = 'chat'

const kitOf = (change: Partial<ProviderCapabilities>): ProviderKit => ({ ...echoKit, declares: { ...NOTHING, ...change } })
const halfOf = (c: ConformanceCase, kit: ProviderKit): boolean => c.needs === undefined || c.needs(kit)
const ids = CASES.map((c) => c.id)
const PAIRS = [...BESIDE_CASES, ...PAIR_CASES]

describe('the conformance suite', () => {
  it.each(Object.entries(CHANGED).filter(([capability]) => capability !== EVERY_CASE_NEEDS))('a case of its own changes with %s', (capability, change) => {
    const proving = CASES.filter((c) => c.proves?.includes(capability as Capability))
    expect(proving.filter((c) => halfOf(c, kitOf(change)) !== halfOf(c, kitOf({}))).map((c) => c.id)).not.toEqual([])
  })

  it('names no two cases the same', () => {
    const all = [...ids, ...PAIRS.map((c) => c.id)]
    expect(all.filter((id, i) => all.indexOf(id) !== i)).toEqual([])
  })

  it('fails, by name, a case a provider needs and nobody has written', () => {
    const unwritten: ConformanceCase = { id: 'sing/loudly', needs: () => true, can: null, cannot: { says: 'silence', run: () => Promise.resolve() } }
    expect(gate(unwritten, echoKit, { echo: { 'sing/loudly': 'later' } })).toEqual({ kind: 'missing', why: 'Echo needs sing/loudly, and nobody has written it' })
  })

  it('lets off only a provider nobody can switch on yet, and only from cases there are', () => {
    for (const [provider, gaps] of Object.entries(GAPS)) {
      expect(isProviderId(provider) && PROVIDERS[provider].status).toBe('preview')
      expect(ids).toEqual(expect.arrayContaining(Object.keys(gaps ?? {})))
    }
  })

  it('runs on every provider a person can switch on', () => {
    const canStart = ({ chat, terminal }: ProviderCapabilities): boolean => chat !== null || terminal !== null
    const kits = KITS.filter((kit) => canStart(PROVIDERS[kit.id].capabilities))
    expect(kits.map((kit) => kit.id).sort()).toEqual(PROVIDER_IDS.filter((id) => canStart(PROVIDERS[id].capabilities)).sort())
    expect(kits.filter(({ id }) => !existsSync(join(import.meta.dirname, `${id}.test.ts`)))).toEqual([])
  })

  it('puts every kit beside another in each case about two that it can do', () => {
    for (const c of PAIRS) {
      const able = new Set(KITS.filter(c.needs ?? (() => true)))
      const ring = ringOf(KITS, c)
      expect(new Set(ring.flatMap(({ one, other }) => (c.alike === true ? [one, other] : [one])))).toEqual(able)
      expect(ring.filter(({ one, other }) => one === other)).toEqual([])
    }
  })

  it('runs on echo, which no one can switch on', () => {
    expect(PROVIDERS[echoKit.id].capabilities).toMatchObject({ chat: null, terminal: null })
    expect(existsSync(join(import.meta.dirname, 'echo.test.ts'))).toBe(true)
  })
})
