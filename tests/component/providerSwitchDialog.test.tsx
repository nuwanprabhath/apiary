/** The popup that carries a conversation to another agent (plan 8.3). */
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { asPtyId, asSessionId } from '@shared/domain/ids'
import type { HandoverDraft, HandoverNote, SwitchResult } from '@shared/domain/provider'
import { closeProviderSwitch, requestProviderSwitch } from '../../src/renderer/state/providerSwitchStore'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'
import { renderApp } from './renderApp'
import type { FakeApiary } from './fakeApiary'
import { sidebarSession, until } from './helpers'
import { withProviders } from './providerFixtures'
import { stays } from '../fixtures/stays'

const NEW_ID = 'aaaaaaaa-0000-0000-0000-000000000002'
const DRAFT: HandoverDraft = {
  from: STD.csv.id, text: 'Quick draft text', carried: 'whole', writer: 'claude', noWriterReason: null,
}

/** A note the test answers when it chooses to. */
function held(): { answer: (n: HandoverNote) => void; call: () => Promise<HandoverNote> } {
  let answer: (n: HandoverNote) => void = () => {}
  const promise = new Promise<HandoverNote>((resolve) => { answer = resolve })
  return { answer: (n) => { answer(n) }, call: () => promise }
}

/** The answer to a switch whose new chat has no row yet. */
const slowResult = (): SwitchResult => ({
  session: { ptyId: asPtyId('new:2'), cwd: '/fixture/work-a', label: 'work-a', provider: 'antigravity', sessionId: asSessionId(NEW_ID) },
  unsentNote: null, error: null,
})

function addSwitched(fake: FakeApiary): void {
  fake.state.sessions.push({ sessionId: NEW_ID, title: 'Carried over', projectPath: '/fixture/work-a', provider: 'antigravity' })
  fake.state.imported.add(NEW_ID)
}

/** A switch that makes the new session, as main would. */
function switches(fake: FakeApiary, result: Partial<SwitchResult> = {}): void {
  fake.override('sessionSwitchProvider', async () => {
    addSwitched(fake)
    return { ...slowResult(), ...result }
  })
}

interface Setup { draft?: Partial<HandoverDraft>; note?: () => Promise<HandoverNote>; result?: Partial<SwitchResult> }

async function openPopup({ draft = {}, note = async () => ({ ok: false, reason: 'failed' }), result }: Setup = {}): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => {
    withProviders({}, {})(f)
    f.override('sessionHandover', async () => ({ ...DRAFT, ...draft }))
    f.override('sessionHandoverNote', note)
    switches(f, result)
  })
  await userEvent.click(sidebarSession(STD.csv.title))
  await userEvent.hover(page.getByTestId('session-title'))
  requestProviderSwitch(STD.csv.id, 'antigravity')
  await expect.element(page.getByTestId('provider-switch-dialog')).toBeVisible()
  await expect.element(box()).toHaveValue(DRAFT.text)
  return fake
}

const box = () => page.getByTestId('handover-text')
const go = () => page.getByTestId('handover-continue')
const source = () => page.getByTestId('handover-source')

describe('switching a chat to another agent', () => {
  it('opens with the draft, says who receives it, and takes a note that arrives', async () => {
    const note = held()
    await openPopup({ note: note.call })
    await expect.element(source()).toMatchTextContent('Quick draft made by Apiary')
    await expect.element(page.getByTestId('handover-recipient')).toMatchTextContent('Sent to Google when you continue')
    await expect.element(page.getByTestId('handover-writing')).toMatchTextContent('Claude')
    note.answer({ ok: true, text: 'The better note' })
    await expect.element(box()).toHaveValue('The better note')
    await expect.element(source()).toMatchTextContent('Written by Claude')
  })

  it('waits for the conversation to be read before it can continue, unless the person writes their own', async () => {
    let answer = (_d: HandoverDraft): void => {}
    const fake = await openPopup()
    closeProviderSwitch()
    await expect.element(page.getByTestId('provider-switch-dialog')).not.toBeInTheDocument()
    fake.override('sessionHandover', () => new Promise<HandoverDraft>((resolve) => { answer = resolve }))
    requestProviderSwitch(STD.csv.id, 'antigravity')
    await expect.element(page.getByTestId('handover-reading')).toMatchTextContent('Reading the conversation')
    await expect.element(go()).toBeDisabled()
    await userEvent.fill(box(), 'My own words')
    await expect.element(go()).toBeEnabled()
    answer(DRAFT)
    await expect.element(page.getByTestId('handover-reading')).not.toBeInTheDocument()
    await expect.element(box()).toHaveValue('My own words')
  })

  it('a late note does not replace an edit', async () => {
    const note = held()
    await openPopup({ note: note.call })
    await userEvent.fill(box(), 'My own words')
    note.answer({ ok: true, text: 'The better note' })
    await expect.element(page.getByTestId('handover-use-note')).toMatchTextContent('Use Claude\'s note')
    await expect.element(box()).toHaveValue('My own words')
    await expect.element(source()).toMatchTextContent('Edited by you')
    await userEvent.click(page.getByTestId('handover-use-note'))
    await expect.element(box()).toHaveValue('The better note')
  })

  it('asks for no note when nothing can write one', async () => {
    const fake = await openPopup({ draft: { writer: null, noWriterReason: 'unsupported' } })
    expect(fake.callsTo('sessionHandoverNote')).toHaveLength(0)
    await expect.element(page.getByTestId('handover-reason')).not.toBeInTheDocument()
  })

  it('continues before the note arrives', async () => {
    const fake = await openPopup({ note: held().call })
    await userEvent.click(go())
    await until(() => fake.callsTo('sessionSwitchProvider').length === 1)
    expect(fake.callsTo('sessionSwitchProvider')[0]).toEqual([
      STD.csv.id, { provider: 'antigravity', handover: DRAFT.text, agreedRecipient: 'antigravity', stopOld: false },
    ])
  })

  it('a failed note keeps the draft and says why', async () => {
    await openPopup({ note: async () => ({ ok: false, reason: 'timeout' }) })
    await expect.element(page.getByTestId('handover-reason')).toMatchTextContent('Claude took too long')
    await expect.element(box()).toHaveValue(DRAFT.text)
  })

  it('says why there is no note when the old agent was not asked', async () => {
    await openPopup({ draft: { writer: null, noWriterReason: 'limit' } })
    await expect.element(page.getByTestId('handover-reason')).toMatchTextContent('usage limit')
  })

  it('says how much of the conversation goes along, until the note is edited', async () => {
    await openPopup()
    await expect.element(page.getByTestId('handover-carried')).toMatchTextContent('The whole conversation goes with it.')
    await userEvent.fill(box(), 'My own words')
    await expect.element(page.getByTestId('handover-carried')).not.toBeInTheDocument()
  })

  it('says a long conversation goes shortened', async () => {
    await openPopup({ draft: { carried: 'shortened' } })
    await expect.element(page.getByTestId('handover-carried')).toMatchTextContent('newest part goes whole')
  })

  it('can start without a note', async () => {
    const fake = await openPopup()
    await userEvent.click(page.getByTestId('handover-empty'))
    await expect.element(box()).toHaveValue('')
    await userEvent.click(go())
    await until(() => fake.callsTo('sessionSwitchProvider').length === 1)
    expect(fake.callsTo('sessionSwitchProvider')[0]?.[1]).toMatchObject({ handover: null })
  })

  it('closes at once and says the other agent is starting, until the switch is answered', async () => {
    const fake = await openPopup()
    let answer = (_r: SwitchResult): void => {}
    fake.override('sessionSwitchProvider', () => new Promise<SwitchResult>((resolve) => { answer = resolve }))
    await userEvent.click(go())
    await expect.element(page.getByTestId('provider-switch-dialog')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('notification')).toHaveAttribute('data-kind', 'progress')
    await expect.element(page.getByTestId('notification-message')).toMatchTextContent('Starting Antigravity.')
    expect(document.querySelector('[data-testid="notification-icon"] [data-busy-animation="braille"]')).not.toBeNull()
    addSwitched(fake)
    answer(slowResult())
    await expect.element(page.getByTestId('session-title')).toMatchTextContent('Carried over')
    await expect.element(page.getByTestId('notification')).not.toBeInTheDocument()
  })

  it('a failed switch says so, and its note is one press away', async () => {
    const fake = await openPopup()
    fake.override('sessionSwitchProvider', async () => { throw new Error('Antigravity is not signed in') })
    await userEvent.fill(box(), 'Keep me')
    await userEvent.click(go())
    await expect.element(page.getByTestId('notification-message')).toMatchTextContent('This chat did not move to Antigravity: Antigravity is not signed in')
    await userEvent.click(page.getByTestId('notification-action'))
    await expect.element(page.getByTestId('handover-error')).toMatchTextContent('Antigravity is not signed in')
    await expect.element(box()).toHaveValue('Keep me')
    await expect.element(go()).toBeEnabled()
  })

  it('says it will stop an agent that is still working', async () => {
    const fake = await openPopup()
    fake.override('activeTabs', async () => [{ windowNumber: 1, key: STD.csv.id, view: 'transcript', status: 'running', provider: 'claude', label: null }])
    fake.emit('activeTabsChanged')
    await expect.element(go()).toMatchTextContent('Stop Claude and continue')
    await userEvent.click(go())
    await until(() => fake.callsTo('sessionSwitchProvider').length === 1)
    expect(fake.callsTo('sessionSwitchProvider')[0]?.[1]).toMatchObject({ stopOld: true })
  })

  it('the new tab takes the old one\'s place and the unsent text moves to its box', async () => {
    const fake = await openPopup()
    await userEvent.keyboard('{Escape}')
    await userEvent.fill(page.getByTestId('composer-input'), 'half typed')
    requestProviderSwitch(STD.csv.id, 'antigravity')
    await expect.element(box()).toHaveValue(DRAFT.text)
    await userEvent.click(go())
    await expect.element(page.getByTestId('session-title')).toMatchTextContent('Carried over')
    expect(document.querySelectorAll('[data-testid="session-tab"]')).toHaveLength(1)
    await expect.element(page.getByTestId('composer-input')).toHaveValue('half typed')
    await expect.element(page.getByTestId('composer-input')).toHaveFocus()
    expect(fake.callsTo('sessionHandoverCancel').length).toBeGreaterThan(0)
  })

  it('a new chat that is slow to start takes the tab once it is listed, with what was typed meanwhile', async () => {
    const fake = await openPopup()
    fake.override('sessionSwitchProvider', async () => slowResult())
    await userEvent.click(go())
    await expect.element(page.getByTestId('notification-message')).toMatchTextContent('Starting Antigravity.')
    await userEvent.fill(page.getByTestId('composer-input'), 'typed while waiting')
    addSwitched(fake)
    fake.emit('treeChanged', { sessions: null })
    await expect.element(page.getByTestId('session-title')).toMatchTextContent('Carried over')
    expect(document.querySelectorAll('[data-testid="session-tab"]')).toHaveLength(1)
    await expect.element(page.getByTestId('composer-input')).toHaveValue('typed while waiting')
  })

  it('a slow new chat does not come in front of the tab the person has gone to', async () => {
    const fake = await openPopup()
    fake.override('sessionSwitchProvider', async () => slowResult())
    await userEvent.click(go())
    await expect.element(page.getByTestId('notification-message')).toMatchTextContent('Starting Antigravity.')
    await userEvent.click(sidebarSession(STD.switcher.title))
    await expect.element(page.getByTestId('session-title')).toMatchTextContent(STD.switcher.title)
    addSwitched(fake)
    fake.emit('treeChanged', { sessions: null })
    await expect.element(page.getByTestId('session-tab').filter({ hasText: 'Carried over' })).toBeInTheDocument()
    await expect.element(page.getByTestId('session-title')).toMatchTextContent(STD.switcher.title)
  })

  it('an unsent note is in the new chat box', async () => {
    await openPopup({ result: { unsentNote: 'The note', error: 'The usage limit is reached' } })
    await userEvent.click(go())
    await expect.element(page.getByTestId('composer-input')).toHaveValue('The note')
    await expect.element(page.getByText('The usage limit is reached')).toBeVisible()
  })

  it('Escape and Cancel close it, cancel the note and change nothing', async () => {
    const note = held()
    const fake = await openPopup({ note: note.call })
    await userEvent.click(page.getByTestId('handover-cancel'))
    await expect.element(page.getByTestId('provider-switch-dialog')).not.toBeInTheDocument()
    await until(() => fake.callsTo('sessionHandoverCancel').length === 1)
    note.answer({ ok: true, text: 'Too late' })
    await stays(() => document.querySelector('[data-testid="provider-switch-dialog"]') === null, 300, 'the popup stays closed')
    expect(fake.callsTo('sessionSwitchProvider')).toHaveLength(0)
    await expect.element(page.getByTestId('session-title')).toMatchTextContent(STD.csv.title)
  })

  it('a note for a popup that was reopened on another session changes nothing', async () => {
    const first = held()
    let asked = 0
    await openPopup({ note: () => (asked++ === 0 ? first.call() : new Promise(() => {})) })
    requestProviderSwitch(STD.switcher.id, 'antigravity')
    await until(() => asked === 2)
    await expect.element(box()).toHaveValue(DRAFT.text)
    first.answer({ ok: true, text: 'For the first session' })
    await stays(() => (box().element() as HTMLTextAreaElement).value === DRAFT.text, 300, 'the second popup keeps its own text')
  })
})
