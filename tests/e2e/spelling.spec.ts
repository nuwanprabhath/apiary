import { test, expect } from '@playwright/test'
import { consenting, launchApiary, importAll, sidebarSession, type Harness } from './helpers'
import { DICTIONARY_LIMIT_MS, linuxDictionary, NO_DICTIONARY_DOWNLOAD, NO_DICTIONARY_HINT } from './spellDictionary'

let h: Harness
let dictionary: Record<string, Buffer> = {}

test.beforeAll(() => {
  test.setTimeout(DICTIONARY_LIMIT_MS)
  dictionary = linuxDictionary()
})

test.beforeEach(async () => {
  // On Linux privacy mode holds the dictionaries, which Chromium otherwise gets from Google.
  h = await launchApiary({ settings: consenting('spellDictionaries'), userDataFiles: dictionary, electronArgs: [NO_DICTIONARY_DOWNLOAD] })
  await importAll(h.page)
  await h.page.getByTestId('sidebar-refresh').click()
  await sidebarSession(h.page, 'Fix CSV export bug').click()
})

test.afterEach(async () => { await h.close() })

test('the machine has a spellchecker dictionary, which flags "recieve" and suggests "receive"', async () => {
  const languages = await h.app.evaluate(({ session }) => session.defaultSession.availableSpellCheckerLanguages)
  expect(languages, 'this proof needs a spellchecker dictionary installed on the machine').not.toHaveLength(0)

  // Chromium loads the dictionary after launch, and until it has, `isWordMisspelled` calls every word
  // correct: read once, this failed whenever the machine was busy at startup.
  await expect.poll(() => h.page.evaluate(() => window.apiary.spellingCheck('recieve')), { timeout: 10_000, message: NO_DICTIONARY_HINT })
    .toMatchObject({ misspelled: true, suggestions: expect.arrayContaining(['receive']) })
})

/** Chromium loads the dictionary after launch; until then every word is correct and no menu opens. */
async function dictionaryLoaded(): Promise<void> {
  await expect.poll(() => h.page.evaluate(() => window.apiary.spellingCheck('recieve')), { timeout: 10_000, message: NO_DICTIONARY_HINT })
    .toMatchObject({ misspelled: true })
}

test('a left-click on a misspelled word offers the suggestions, and choosing one replaces the word', async () => {
  await dictionaryLoaded()
  const input = h.page.getByTestId('composer-input')
  await input.fill('recieve')

  // The middle of the box is past the end of the text, so the caret lands after the word.
  await input.click()
  const menu = h.page.getByTestId('spelling-menu')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'receive', exact: true }).click()

  await expect(input).toHaveValue('receive')
  await expect(menu).toHaveCount(0)
})

test('Paste from the menu puts the clipboard into the box', { tag: '@serial' }, async () => {
  await h.app.evaluate(({ clipboard }) => clipboard.writeText('PASTED'))
  const input = h.page.getByTestId('composer-input')
  await input.fill('hello ')

  await input.click({ button: 'right' })
  await h.page.getByTestId('text-menu').getByRole('menuitem', { name: 'Paste', exact: true }).click()

  await expect(input).toHaveValue('hello PASTED')
})
