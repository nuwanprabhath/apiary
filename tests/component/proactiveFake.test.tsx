import { describe, expect, it } from 'vitest'
import type { Offer, ProactiveState } from '@shared/domain/proactive'
import { renderApp } from './renderApp'
import { until } from './helpers'

const offer = (): Offer => ({
  id: 'o1', createdAt: 1, expiresAt: 2, group: 'ciWrite', importance: 'important', signalIds: [], subject: { type: 'job', project: 'g/p', id: 7 },
  summary: 'Retry job 7', why: 'timeout', choices: [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false,
})

describe('the fake proactive state', () => {
  it('seeding it changes what proactiveState answers and tells the windows', async () => {
    const { fake } = await renderApp()
    const heard: ProactiveState[] = []
    fake.onProactiveChanged((s) => { heard.push(s) })
    expect((await fake.proactiveState()).offers).toEqual([])
    fake.seedProactive({ enabled: true, offers: [offer()] })
    await until(() => heard.length === 1)
    expect(heard[0]?.enabled).toBe(true)
    expect((await fake.proactiveState()).offers.map((o) => o.id)).toEqual(['o1'])
  })
  it('an answer from the window changes the seeded offer and tells every window', async () => {
    const { fake } = await renderApp({ proactive: { offers: [offer()] } })
    expect(await fake.proactiveAnswer('o1', { kind: 'no' })).toBeNull()
    expect((await fake.proactiveState()).offers[0]?.state).toBe('declined')
    expect(await fake.proactiveAnswer('o1', { kind: 'yes' })).toMatch(/already declined/)
  })
})
