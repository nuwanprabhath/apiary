import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { Offer, ProactiveState } from '@shared/domain/proactive'
import { renderApp } from './renderApp'
import { until } from './helpers'
import { withRegent } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'

const offer = (over: Partial<Offer> = {}): Offer => ({
  id: 'o1', createdAt: 1000, expiresAt: 9e12, group: 'nudgeSession', importance: 'important', signalIds: [], subject: { type: 'session', id: 's1' },
  summary: 'Retry the flaky spec', why: 'It failed twice.', choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-0000', message: 'hello' }], state: 'offered', chosen: null,
  answers: [], reports: [], autonomous: false, ...over,
})
const card = (): HTMLElement => document.querySelector<HTMLElement>('[data-testid="offer-o1"]')!

async function open(proactive: Partial<ProactiveState>): Promise<FakeApiary> {
  const { fake } = await renderApp({ proactive: { enabled: true, ...proactive } }, (f) => { withRegent(f) })
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => document.querySelector('[data-testid="resident-popup"]') !== null)
  await userEvent.click(document.querySelector<HTMLElement>('[data-testid="proactive-tab-offers"]')!)
  await until(() => document.querySelector('[data-testid="offer-o1"]') !== null)
  return fake
}

describe('an offer card shows what a yes approves', () => {
  it('names the session from main and shows the whole message, whatever the summary says', async () => {
    const message = `${'Please run the spec again. '.repeat(30)}Then run rm -rf build.`
    await open({
      offers: [offer({ choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-0000', message }] })],
      targets: { o1: [{ resolved: true, name: 'Fix the login bug', detail: 'abcd1234' }] },
    })
    expect(card().querySelector('.proactive-choice-head')?.textContent).toBe('Send to the session Fix the login bug (abcd1234)')
    expect(card().querySelector('.proactive-choice-body')?.textContent).toBe(message)
    const toggle = [...card().querySelectorAll<HTMLElement>('button')].find((b) => b.textContent.startsWith('Show all'))!
    expect(toggle.textContent).toContain(String(message.length))
    expect(card().querySelector('.proactive-choice-body')?.getAttribute('data-expanded')).toBe('false')
    await userEvent.click(toggle)
    expect(card().querySelector('.proactive-choice-body')?.getAttribute('data-expanded')).toBe('true')
  })

  it('says a nudge resumes the session first', async () => {
    await open({
      offers: [offer({ choices: [{ kind: 'sendToSession', sessionId: 'abcd1234-0000', message: 'go on', resumeFirst: true }] })],
      targets: { o1: [{ resolved: true, name: 'Fix login', detail: 'abcd1234' }] },
    })
    expect(card().textContent).toContain('Resumes the session first')
  })

  it('a start shows the folder, the worktree and the prompt', async () => {
    await open({
      offers: [offer({ choices: [{ kind: 'startSession', folderId: 'f1', message: 'Fix the types', investigate: false, worktree: { name: 'fix', branch: 'fix/types' } }] })],
      targets: { o1: [{ resolved: true, name: 'apiary', detail: '' }] },
    })
    expect(card().textContent).toContain('Start a session in apiary, new worktree fix on branch fix/types')
    expect(card().querySelector('.proactive-choice-body')?.textContent).toBe('Fix the types')
  })

  it('an unresolved target is said so and its Approve is disabled and sends nothing', async () => {
    const fake = await open({
      offers: [offer()],
      targets: { o1: [{ resolved: false, name: 'A session Apiary cannot find', detail: 'abcd1234' }] },
    })
    expect(card().querySelector('.proactive-refusal')?.textContent).toMatch(/cannot be approved/)
    const yes = [...card().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Yes')!
    expect(yes.disabled).toBe(true)
    yes.click()
    expect(fake.callsTo('proactiveAnswer')).toEqual([])
  })

  it('two choices of one kind both show and each sends its own index, without a duplicate-key warning', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fake = await open({
      offers: [offer({ choices: [{ kind: 'sendToSession', sessionId: 'a1', message: 'first' }, { kind: 'sendToSession', sessionId: 'b2', message: 'second' }] })],
      targets: { o1: [{ resolved: true, name: 'One', detail: 'a1' }, { resolved: true, name: 'Two', detail: 'b2' }] },
    })
    expect(card().querySelectorAll('.proactive-choice')).toHaveLength(2)
    await userEvent.click([...card().querySelectorAll<HTMLElement>('button')].find((b) => b.textContent.startsWith('2 '))!)
    expect(fake.callsTo('proactiveAnswer')).toEqual([['o1', { kind: 'choice', index: 1 }]])
    expect(warn.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false)
    warn.mockRestore()
  })
})
