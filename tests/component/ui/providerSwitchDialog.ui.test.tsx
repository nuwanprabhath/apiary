/** The popup that carries a conversation to another agent, in each of its states (plan 8.3). */
import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { HandoverDraft, HandoverNote } from '@shared/domain/provider'
import { closeProviderSwitch, requestProviderSwitch } from '../../../src/renderer/state/providerSwitchStore'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import type { FakeApiary } from '../fakeApiary'
import { renderApp } from '../renderApp'
import { sidebarSession } from '../helpers'
import { withProviders } from '../providerFixtures'
import { reviewUi } from './review'

const TEXT = [
  'Goal: fix the CSV export so quoted commas and newlines survive a round trip.',
  'Done: the writer quotes every field; a test covers embedded newlines.',
  'Left: the importer still splits on raw newlines in src/import/readRows.ts.',
  'Say in one or two sentences where things stand, then wait. Change nothing yet.',
].join('\n\n')
const DRAFT: HandoverDraft = {
  from: STD.csv.id, text: TEXT, carried: 'whole', writer: 'claude', noWriterReason: null,
}
const never = (): Promise<HandoverNote> => new Promise<HandoverNote>(() => {})

async function popup(draft: Partial<HandoverDraft>, note: () => Promise<HandoverNote>): Promise<FakeApiary> {
  const { fake } = await renderApp({}, (f) => {
    withProviders({}, {})(f)
    f.override('sessionHandover', async () => ({ ...DRAFT, ...draft }))
    f.override('sessionHandoverNote', note)
  })
  await userEvent.click(sidebarSession(STD.csv.title))
  await userEvent.hover(page.getByTestId('session-title'))
  requestProviderSwitch(STD.csv.id, 'antigravity')
  await expect.element(page.getByTestId('handover-text')).toHaveValue(draft.text ?? TEXT)
  return fake
}

afterEach(() => { closeProviderSwitch() })

describe('UI: the switch popup', () => {
  it('the draft while the note is being written', async () => {
    await popup({}, never)
    await reviewUi('switch popup writing')
  })

  it('the conversation still being read', async () => {
    const fake = await popup({}, never)
    closeProviderSwitch()
    await expect.element(page.getByTestId('provider-switch-dialog')).not.toBeInTheDocument()
    fake.override('sessionHandover', () => new Promise<HandoverDraft>(() => {}))
    requestProviderSwitch(STD.csv.id, 'antigravity')
    await expect.element(page.getByTestId('handover-reading')).toBeVisible()
    await reviewUi('switch popup reading')
  })

  it('a note that arrived after an edit, offered by a button', async () => {
    let answer: (n: HandoverNote) => void = () => {}
    await popup({}, () => new Promise<HandoverNote>((resolve) => { answer = resolve }))
    await userEvent.type(page.getByTestId('handover-text'), ' And keep the header row.')
    answer({ ok: true, text: 'The better note' })
    await expect.element(page.getByTestId('handover-use-note')).toBeVisible()
    await reviewUi('switch popup edited with note')
  })

  it('at a limit, with a conversation too long to carry whole', async () => {
    await popup({ writer: null, noWriterReason: 'limit', carried: 'shortened' }, never)
    await reviewUi('switch popup at a limit')
  })

  it('the other agent starting', async () => {
    const fake = await popup({}, never)
    fake.override('sessionSwitchProvider', () => new Promise(() => {}))
    await userEvent.click(page.getByTestId('handover-continue'))
    await expect.element(page.getByTestId('notification-message')).toBeVisible()
    await reviewUi('switch starting')
  })

  it('a long note, a failed switch and a working session', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `${String(i + 1)}. ${TEXT.split('\n')[0] ?? ''}`).join('\n')
    const fake = await popup({ text: long, writer: null }, never)
    fake.override('activeTabs', async () => [
      { windowNumber: 1, key: STD.csv.id, view: 'transcript', status: 'running', provider: 'claude', label: null },
    ])
    fake.emit('activeTabsChanged')
    fake.override('sessionSwitchProvider', () => Promise.reject(new Error(
      'Antigravity could not start: it is not signed in. Sign in from a terminal with agy, then try again.',
    )))
    await expect.element(page.getByTestId('handover-continue')).toMatchTextContent('Stop Claude and continue')
    await userEvent.click(page.getByTestId('handover-continue'))
    await userEvent.click(page.getByTestId('notification-action'))
    await expect.element(page.getByTestId('handover-error')).toBeVisible()
    await reviewUi('switch popup failed and working')
    // Who receives the text and the button that sends it are both on screen at the narrow floor.
    await page.viewport(620, 700)
    for (const id of ['handover-recipient', 'handover-continue']) {
      expect(page.getByTestId(id).element().getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight)
    }
  })
})
