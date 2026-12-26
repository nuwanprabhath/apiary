import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import { FIXTURE_SESSIONS, type FakeApiary, type FakeSession } from './fakeApiary'
import { until, sidebarSession } from './helpers'
import { must } from './must'
import { agyWithout, arrangeProviders } from './providersKit'

/** Opens the import dialog the way the menu does — a main-process event, in the fake. */
async function openImportDialog(fake: FakeApiary): Promise<void> {
  fake.emit('openImportDialog')
  await expect.element(page.getByTestId('import-dialog')).toBeVisible()
  // The dialog mounts before `window.apiary.discovered()` resolves (a `.then(setRows)` in
  // ImportDialog), so it first paints with zero rows and zero checkboxes. Every scenario in this
  // file discovers at least one session, so waiting for the first checkbox is the general "the
  // dialog has finished loading" signal the rest of the file can build on without repeating it.
  await until(() => page.getByTestId('import-session-checkbox').elements().length > 0)
}

/** Every `import-group` section whose path text includes `path`, as raw elements. */
function groupsContaining(path: string): HTMLElement[] {
  return page.getByTestId('import-group').elements()
    .filter((el): el is HTMLElement => el.textContent?.includes(path) === true)
}

describe('the import dialog', () => {
  describe('default fixture (one session per group)', () => {
    it('lists every discovered session grouped by folder', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await expect.element(page.getByRole('dialog', { name: 'Import Sessions', exact: true })).toBeVisible()
      await until(() => page.getByTestId('import-group').elements().length === 4)
      await until(() => page.getByTestId('import-session-checkbox').elements().length === 4)
      // This one is the row inside the dialog, not the sidebar behind it.
      await expect.element(page.getByTestId('import-dialog').getByText('Fix CSV export bug')).toBeVisible()
    })

    it('imports only the ticked sessions', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.click(must(page.getByTestId('import-session-checkbox').all()[0]))
      await userEvent.click(page.getByTestId('import-confirm'))

      await expect.element(page.getByTestId('import-dialog')).not.toBeInTheDocument()
      await until(() => page.getByTestId('session-item').elements().length === 1)
    })

    it('searching narrows the list', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.fill(page.getByTestId('import-search'), 'csv')
      await expect.poll(() => page.getByTestId('import-session-checkbox').elements().length).toBe(1)
    })

    it('cancelling imports nothing', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.click(must(page.getByTestId('import-session-checkbox').all()[0]))
      await userEvent.click(page.getByTestId('import-cancel'))
      await expect.element(page.getByTestId('import-dialog')).not.toBeInTheDocument()
      await expect.element(page.getByTestId('sidebar-empty')).toBeVisible()
    })

    it('already-imported sessions come back ticked and disabled', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.click(must(page.getByTestId('import-session-checkbox').all()[0]))
      await userEvent.click(page.getByTestId('import-confirm'))
      await until(() => page.getByTestId('session-item').elements().length === 1)

      await openImportDialog(fake)
      const first = must(page.getByTestId('import-session-checkbox').all()[0])
      await expect.element(first).toBeChecked()
      await expect.element(first).toBeDisabled()
    })
  })

  describe('folder with two sessions', () => {
    // Scoped to this describe block only, rather than added to the shared default fixture: the
    // default fixture's every group holds exactly one session, which is exactly what makes the
    // other tests in this file able to assert exact-count totals (4 groups, 4 checkboxes) without
    // those counts drifting for reasons unrelated to what each test covers. A second session in
    // "work-a" is needed only to prove that ticking a folder header selects *every* session in
    // that folder, not just one — so it is added only here, alongside the fixture's own four.
    const secondInWorkA: FakeSession = {
      sessionId: '77777777-7777-7777-7777-777777777777',
      title: 'Second session in work-a',
      projectPath: '/fixture/work-a',
    }

    it('ticking the folder header selects every session in it', async () => {
      const { fake } = await renderApp({ imported: 'none', sessions: [...FIXTURE_SESSIONS, secondInWorkA] })
      await openImportDialog(fake)

      const workAGroup = must(groupsContaining('/fixture/work-a')[0])
      const workBGroup = must(groupsContaining('/fixture/work-b')[0])

      // Sanity on the fixture shape itself: work-a now holds two sessions, work-b still one.
      expect(workAGroup.querySelectorAll('[data-testid="import-session-checkbox"]').length).toBe(2)
      expect(workBGroup.querySelectorAll('[data-testid="import-session-checkbox"]').length).toBe(1)

      const workAGroupCheckbox = workAGroup.querySelector('[data-testid="import-group-checkbox"]') as HTMLElement
      await userEvent.click(workAGroupCheckbox)

      // Both of work-a's sessions must now be checked...
      const workASessionCheckboxes = [...workAGroup.querySelectorAll<HTMLInputElement>('[data-testid="import-session-checkbox"]')]
      expect(must(workASessionCheckboxes[0]).checked).toBe(true)
      expect(must(workASessionCheckboxes[1]).checked).toBe(true)
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('2')

      // ...while work-b, a different group, is untouched.
      const workBCheckbox = workBGroup.querySelector<HTMLInputElement>('[data-testid="import-session-checkbox"]')!
      expect(workBCheckbox.checked).toBe(false)

      await userEvent.click(page.getByTestId('import-confirm'))
      await expect.element(page.getByTestId('import-dialog')).not.toBeInTheDocument()

      // Both of work-a's sessions actually made it through the import, not just one of them.
      await expect.element(sidebarSession('Fix CSV export bug')).toBeVisible()
      await expect.element(sidebarSession('Second session in work-a')).toBeVisible()
      await until(() => page.getByTestId('session-item').elements().length === 2)
    })
  })

  describe('folder checkbox state', () => {
    it('a folder whose every session is already imported shows as checked, not unchecked', async () => {
      // The header used to count only the sessions ticked in *this* visit, so a folder that was
      // fully imported on a previous one came back with an unchecked box — which reads as "none of
      // this folder is in", when in fact all of it is.
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      const group = must(groupsContaining('/fixture/work-a')[0])
      await userEvent.click(group.querySelector('[data-testid="import-group-checkbox"]') as HTMLElement)
      await userEvent.click(page.getByTestId('import-confirm'))
      await until(() => page.getByTestId('session-item').elements().length === 1)

      await openImportDialog(fake)
      const again = must(groupsContaining('/fixture/work-a')[0])
      const againCheckbox = again.querySelector('[data-testid="import-group-checkbox"]') as HTMLElement
      await expect.element(againCheckbox).toBeChecked()
      // Still disabled — there is nothing left in it to change — but it now says so honestly.
      await expect.element(againCheckbox).toBeDisabled()
    })

    it('ticking every session in a folder one by one checks the folder itself', async () => {
      const secondInWorkA: FakeSession = {
        sessionId: '77777777-7777-7777-7777-777777777777',
        title: 'Second in work-a',
        projectPath: '/fixture/work-a',
      }
      const { fake } = await renderApp({ imported: 'none', sessions: [...FIXTURE_SESSIONS, secondInWorkA] })
      await openImportDialog(fake)
      const group = must(groupsContaining('/fixture/work-a')[0])
      const boxes = [...group.querySelectorAll<HTMLInputElement>('[data-testid="import-session-checkbox"]')]
      expect(boxes.length).toBe(2)

      const groupBox = group.querySelector<HTMLInputElement>('[data-testid="import-group-checkbox"]')!
      expect(groupBox.checked).toBe(false)

      await userEvent.click(must(boxes[0]))
      // One of two: neither in nor out, and the box says so rather than claiming either.
      expect(groupBox.checked).toBe(false)
      expect(groupBox.indeterminate).toBe(true)

      await userEvent.click(must(boxes[1]))
      expect(groupBox.checked).toBe(true)
      expect(groupBox.indeterminate).toBe(false)
    })

    // 'the scrollbar has arrow buttons that step by a line, not a page' stays in e2e: it clicks the
    // native `::-webkit-scrollbar-button` pseudo-elements, and synthetic mouse events in this
    // browser-mode harness reach the hover state (confirmed: `data-scrolling` activates and the
    // coordinates land inside the button's box) but do not register as a click on the native
    // scrollbar chrome itself, so `scrollTop` never moves. That is a property of automating native
    // scrollbar UI in this environment, not something the fake or a different arrangement fixes.
  })

  describe('a session the person removed', () => {
    const REMOVED: FakeSession = {
      sessionId: '77777777-7777-7777-7777-777777777777',
      title: 'Taken out of work-a',
      projectPath: '/fixture/work-a',
    }
    const ONLY_REMOVED: FakeSession = {
      sessionId: '88888888-8888-8888-8888-888888888888',
      title: 'Alone in its folder',
      projectPath: '/fixture/work-z',
    }
    const row = (title: string): HTMLElement =>
      must([...document.querySelectorAll<HTMLElement>('.import-row')].find((el) => el.textContent?.includes(title) === true))
    const box = (title: string): HTMLInputElement => must(row(title).querySelector<HTMLInputElement>('input') ?? undefined)
    const groupBox = (path: string): HTMLInputElement =>
      must(must(groupsContaining(path)[0]).querySelector<HTMLInputElement>('[data-testid="import-group-checkbox"]') ?? undefined)

    async function openWithRemoved(): Promise<void> {
      const { fake } = await renderApp({ imported: 'none', sessions: [...FIXTURE_SESSIONS, REMOVED, ONLY_REMOVED] }, (f) => {
        for (const { sessionId } of [REMOVED, ONLY_REMOVED]) { f.state.imported.add(sessionId); f.state.archived.add(sessionId) }
      })
      await openImportDialog(fake)
    }

    it('is listed as removed, and "Select every session" neither counts it nor brings it back', async () => {
      await openWithRemoved()
      expect(row(REMOVED.title).textContent).toContain('Removed')
      expect(row(REMOVED.title).title).toContain('Tick it to bring it back')
      expect(box(REMOVED.title).checked).toBe(false)
      expect(row('Fix CSV export bug').textContent).not.toContain('Removed')
      await expect.element(page.getByTestId('import-dialog').getByText('(4 not yet imported)')).toBeVisible()

      await userEvent.click(page.getByTestId('import-select-all'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('4 selected')
      await expect.element(page.getByTestId('import-select-all')).toBeChecked()
      expect(box(REMOVED.title).checked).toBe(false)

      await userEvent.click(page.getByTestId('import-confirm'))
      await until(() => page.getByTestId('session-item').elements().length === 4)
      expect(sidebarSession(REMOVED.title).elements()).toEqual([])
      expect(sidebarSession(ONLY_REMOVED.title).elements()).toEqual([])
    })

    it('stays out when its folder is ticked, and the folder does not count it', async () => {
      await openWithRemoved()
      expect(must(groupsContaining('/fixture/work-a')[0]).querySelector('.import-group-label')?.textContent).toBe('/fixture/work-a1')

      await userEvent.click(groupBox('/fixture/work-a'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('1 selected')
      expect(groupBox('/fixture/work-a').checked).toBe(true)
      expect(groupBox('/fixture/work-a').indeterminate).toBe(false)
      expect(box(REMOVED.title).checked).toBe(false)

      // A folder with nothing else in it has nothing for its own box to do.
      expect(groupBox('/fixture/work-z').disabled).toBe(true)
      expect(groupBox('/fixture/work-z').checked).toBe(false)

      await userEvent.click(page.getByTestId('import-confirm'))
      await expect.element(sidebarSession('Fix CSV export bug')).toBeVisible()
      expect(sidebarSession(REMOVED.title).elements()).toEqual([])
    })

    it('comes back with its own tick, which the other boxes leave as it is', async () => {
      await openWithRemoved()
      await userEvent.click(box(REMOVED.title))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('1 selected')

      await userEvent.click(page.getByTestId('import-select-all'))
      await userEvent.click(page.getByTestId('import-select-all'))
      await userEvent.click(groupBox('/fixture/work-a'))
      await userEvent.click(groupBox('/fixture/work-a'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('1 selected')
      expect(box(REMOVED.title).checked).toBe(true)

      await userEvent.click(page.getByTestId('import-confirm'))
      await expect.element(sidebarSession(REMOVED.title)).toBeVisible()
      await until(() => page.getByTestId('session-item').elements().length === 1)
    })
  })

  describe('dialog behaviour', () => {
    it('Escape closes the import dialog', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.keyboard('{Escape}')
      await expect.element(page.getByTestId('import-dialog')).not.toBeInTheDocument()
    })

    it('one checkbox selects every session listed', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('0 selected')

      await userEvent.click(page.getByTestId('import-select-all'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('4 selected')
      const boxes = page.getByTestId('import-session-checkbox').all()
      await expect.element(must(boxes[0])).toBeChecked()
      await expect.element(must(boxes[3])).toBeChecked()

      // Unticking it puts everything back, rather than leaving a half-selected mess behind.
      await userEvent.click(page.getByTestId('import-select-all'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('0 selected')
    })

    it('select-all follows the search, so it never quietly picks rows you filtered out', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      await userEvent.fill(page.getByTestId('import-search'), 'csv')
      await until(() => page.getByTestId('import-session-checkbox').elements().length === 1)

      await userEvent.click(page.getByTestId('import-select-all'))
      await expect.element(page.getByTestId('import-count')).toMatchTextContent('1 selected')
    })

    it('hovering a session shows its full name and how old it is', async () => {
      const { fake } = await renderApp({ imported: 'none' })
      await openImportDialog(fake)
      // The visible label is ellipsized to fit; the tooltip is where the whole thing lives, along
      // with the one other fact you need to tell two similar sessions apart.
      const row = [...document.querySelectorAll<HTMLElement>('.import-row')]
        .find((el) => el.textContent?.includes('Fix CSV export bug') === true)!
      const tip = row.getAttribute('title')
      expect(tip).toContain('Fix CSV export bug')
      expect(tip).toMatch(/Last active/i)
    })
  })

  it('says which agent cannot list its own sessions, and names no other', async () => {
    const { fake } = await renderApp({ imported: 'none' }, (f) => { arrangeProviders(f, { antigravity: agyWithout({ import: false }) }) })
    await openImportDialog(fake)
    await expect.element(page.getByTestId('import-not-listed-antigravity')).toMatchTextContent('Antigravity cannot list its own sessions')
    expect(document.querySelector('[data-testid="import-not-listed-claude"]')).toBeNull()
  })
})
