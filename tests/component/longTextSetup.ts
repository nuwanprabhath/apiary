/**
 * An app whose one session has a title of thousands of characters, a very long branch and a very
 * long folder, given straight to the window (past main's own cap), and a way into every popup that
 * names them. Driven by `longText.test.tsx` (size and buttons) and `ui/longText.ui.test.tsx` (the audit).
 */
import { page, userEvent } from 'vitest/browser'
import { emptyChatState, type ChatModelInfo, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import type { GitRefEntry } from '@shared/types'
import { closeProviderSwitch, requestProviderSwitch } from '../../src/renderer/state/providerSwitchStore'
import type { FakeApiary } from './fakeApiary'
import type { FakeOptions } from './fake/state'
import { hoverWhenStill, mouse, until } from './helpers'
import { must } from './must'
import { withProviders } from './providerFixtures'
import { mountedFake, renderApp } from './renderApp'

const LONG_ID = '00000000-0000-4000-8000-00000000abcd'
const OTHER_ID = '00000000-0000-4000-8000-00000000abce'
const LONG_TITLE = ('This work was started with Antigravity. Here is where it stands. Last answer: a comparison of **Gemini Helium** and '
  + '**Gemini Hydrogen**: | Feature | Gemini Hydrogen | Gemini Helium | | :--- | :--- | :--- | ').repeat(18).slice(0, 3000).trim()
const LONG_BRANCH = `3278-core-trim-oversized-state-dump-${'before-the-nightly-export-job-reads-it-'.repeat(5)}end`
const LONG_LABEL = `monitor-${'averylongfoldernamewithnobreaks'.repeat(5)}`
const LONG_PATH = `/fixture/${'work-in-progress/'.repeat(8)}${LONG_LABEL}`
const ERROR = `Command failed: git worktree add ${LONG_PATH} ${LONG_BRANCH} fatal: could not create work tree dir. `.repeat(8)

const OPTIONS: FakeOptions = {
  projects: [
    { path: LONG_PATH, label: LONG_LABEL, branch: LONG_BRANCH },
    { path: `${LONG_PATH}.wt`, label: `${LONG_LABEL}.wt`, branch: `${LONG_BRANCH}-2`, isWorktree: true, parent: LONG_PATH },
  ],
  sessions: [
    { sessionId: LONG_ID, title: LONG_TITLE, projectPath: LONG_PATH, gitBranch: LONG_BRANCH, note: LONG_TITLE },
    { sessionId: OTHER_ID, title: `Second: ${LONG_TITLE}`, projectPath: `${LONG_PATH}.wt`, gitBranch: LONG_BRANCH },
  ],
  library: { groups: [{ id: 'g1', name: LONG_TITLE.slice(0, 200) }] },
  refs: { local: [`${LONG_BRANCH}-2`, 'main'].map((name): GitRefEntry => ({ name, relativeDate: '2 days ago', author: 'Test', shortSha: 'abc1234', subject: LONG_TITLE })) },
}

export async function renderLong(live = false): Promise<FakeApiary> {
  const opts: FakeOptions = live ? { ...OPTIONS, sessions: must(OPTIONS.sessions).map((s) => ({ ...s, isLive: true })) } : OPTIONS
  const { fake } = await renderApp(opts, (f) => {
    withProviders(opts, {})(f)
    f.override('sessionHandover', async () => ({ from: asSessionId(LONG_ID), text: LONG_TITLE, carried: 'whole', writer: null, noWriterReason: null }))
    f.override('gitCheckoutBranch', async () => ({
      ok: false, conflict: { branch: `${LONG_BRANCH}-2`, worktreePath: LONG_PATH, label: LONG_LABEL, current: LONG_BRANCH, choices: [LONG_BRANCH, 'main'] },
    }))
    f.override('renameSession', async () => { throw new Error(ERROR) })
    f.override('setSessionNote', async () => { throw new Error(ERROR) })
  })
  return fake
}

const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
/** The popup a state opened, once it is on screen. */
export const popupOf = (testId: string): HTMLElement | null => all(`[data-testid="${testId}"]`).at(-1) ?? null
/** The session's row in the folder tree, which is drawn last. */
const row = (): HTMLElement => must(all(`.session-row-wrap[data-session-id="${LONG_ID}"]`).at(-1))
const folder = (): HTMLElement => must(all('.project-row-wrap')[0])
const tab = (): HTMLElement => must(all('[data-testid="session-tab"]')[0])

async function rowButton(testId: string): Promise<HTMLElement> {
  await hoverWhenStill(row())
  const button = must(row().querySelector<HTMLElement>(`[data-testid="${testId}"]`))
  await until(() => button.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
  return button
}

async function openTab(): Promise<void> {
  if (all('[data-testid="session-tab"]').length === 0) await userEvent.click(must(row().querySelector<HTMLElement>('[data-testid="session-item"]')))
  await until(() => all('[data-testid="session-tab"]').length > 0)
}

async function menuItem(at: HTMLElement, item: string): Promise<void> {
  await userEvent.click(at, { button: 'right', position: { x: 30, y: 8 } })
  await userEvent.click(page.getByTestId(`context-menu-${item}`))
}

/** A drop the browser would make: the drag itself is `moveSession.test.tsx`'s to prove. */
async function dropOnOtherFolder(): Promise<void> {
  const data = new DataTransfer()
  data.setData('application/x-apiary-session', LONG_ID)
  must(all('[data-testid="project-toggle"]')[1]).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
}

interface LongState {
  name: string
  /** The popup's test id. */
  popup: string
  open: () => Promise<void>
  /** False where the window has no room for the control that opens it. */
  opens?: () => boolean
  /** Escape unless something else puts it away. */
  close?: () => Promise<void>
  /** The session is running elsewhere, so opening it asks. */
  live?: boolean
}

const away = async (): Promise<void> => { await mouse.move(1, window.innerHeight - 1) }

/** The strip of a pane in a 620px window has no room for its list button, so there is no list to open there. */
const hasListButton = (): boolean => popupOf('session-tab-list')?.checkVisibility() === true

/** Opens both sessions, so the pane has a tab list. */
async function openTabList(): Promise<void> {
  if (all('[data-testid="session-tab"]').length < 2) {
    for (const id of [OTHER_ID, LONG_ID]) await userEvent.click(must(all(`.session-row-wrap[data-session-id="${id}"] [data-testid="session-item"]`).at(-1)))
    await until(() => all('[data-testid="session-tab"]').length === 2)
  }
  if (hasListButton()) await userEvent.click(page.getByTestId('session-tab-list'))
}

async function failToSaveANote(): Promise<void> {
  await userEvent.click(await rowButton('note-session-button'))
  await userEvent.click(page.getByTestId('note-save'))
}

const LONG_EFFORT = 'thinking-as-long-as-it-takes-for-this-one-with-nothing-held-back'
const LONG_MODELS: ChatModelInfo[] = Array.from({ length: 14 }, (_, i) => ({
  value: `vendor/${'averylongmodelnamewithnobreaks'.repeat(6)}-${String(i)}`, displayName: `${'averylongmodelnamewithnobreaks'.repeat(6)}-${String(i)}`,
  description: LONG_TITLE, efforts: [{ id: LONG_EFFORT, label: LONG_EFFORT }],
}))

/** A chat whose program names its models and efforts at the greatest length Apiary takes. */
async function openModels(): Promise<void> {
  await openTab()
  const fake = must(mountedFake())
  const state: ChatState = { ...emptyChatState(asSessionId(LONG_ID)), status: 'idle', model: must(LONG_MODELS[0]).value, effort: LONG_EFFORT, models: LONG_MODELS }
  fake.state.chats.set(LONG_ID, state)
  fake.emit('chatChanged', { kind: 'full', state })
  await until(() => popupOf('composer-model-pill')?.textContent.includes('averylongmodelname') === true)
  await userEvent.click(page.getByTestId('composer-model-pill'))
}

export const LONG_STATES: readonly LongState[] = [
  { name: 'row layout picker', popup: 'layout-picker', open: async () => { await userEvent.hover(await rowButton('split-session-button')) }, close: away },
  { name: 'tab layout picker', popup: 'layout-picker', open: async () => { await openTab(); await userEvent.hover(tab()); await userEvent.click(must(tab().querySelector('[data-testid="session-tab-layout"]'))) } },
  { name: 'remove dialog', popup: 'delete-session-dialog', open: async () => { await userEvent.click(await rowButton('delete-session-button')) } },
  { name: 'note dialog', popup: 'note-dialog', open: async () => { await userEvent.click(await rowButton('note-session-button')) } },
  { name: 'move dialog', popup: 'move-session-dialog', open: dropOnOtherFolder },
  { name: 'schedule dialog', popup: 'schedule-dialog', open: () => menuItem(row(), 'schedule-message') },
  { name: 'conflict dialog', popup: 'conflict-dialog', live: true, open: async () => { await openTab(); await userEvent.click(page.getByTestId('resume-button')) } },
  { name: 'provider switch', popup: 'provider-switch-dialog', open: async () => { requestProviderSwitch(asSessionId(LONG_ID), 'antigravity') }, close: async () => { closeProviderSwitch() } },
  {
    name: 'new worktree', popup: 'new-worktree-dialog', open: async () => {
      await userEvent.click(must(folder().querySelector('[data-testid="new-session-button"]')))
      await userEvent.click(page.getByTestId('context-menu-new-worktree'))
    },
  },
  { name: 'change branch', popup: 'branch-switcher', open: () => menuItem(folder(), 'change-branch') },
  {
    name: 'worktree conflict', popup: 'worktree-conflict-dialog', open: async () => {
      await menuItem(folder(), 'change-branch')
      await userEvent.click(page.getByTestId('branch-switcher-branch-row').first())
    },
  },
  { name: 'model picker', popup: 'composer-model-menu', open: openModels },
  { name: 'tab list', popup: 'tab-list-menu', open: openTabList, opens: hasListButton },
  {
    name: 'error notification', popup: 'notification', open: failToSaveANote,
    close: async () => { await userEvent.click(page.getByTestId('notification-close').first()) },
  },
  { name: 'row menu', popup: 'sidebar-menu', open: async () => { await userEvent.click(row(), { button: 'right', position: { x: 30, y: 8 } }) } },
  { name: 'folder menu', popup: 'sidebar-menu', open: async () => { await userEvent.click(folder(), { button: 'right', position: { x: 30, y: 8 } }) } },
  { name: 'tab menu', popup: 'tab-menu', open: async () => { await openTab(); await userEvent.click(tab(), { button: 'right', position: { x: 30, y: 8 } }) } },
  { name: 'session hover card', popup: 'session-hover-card', open: async () => { await userEvent.hover(row()) }, close: away },
  { name: 'folder hover card', popup: 'folder-hover-card', open: async () => { await userEvent.hover(must(folder().querySelector('[data-testid="project-toggle"]'))) }, close: away },
]

/** Opens the state and waits for its popup; null where there is no room to open it. */
export async function openState(state: LongState): Promise<HTMLElement | null> {
  await state.open()
  if (state.opens?.() === false) return null
  await until(() => popupOf(state.popup) !== null)
  return must(popupOf(state.popup))
}

/** Puts it away again, whatever it was. */
export async function closeState(state: LongState): Promise<void> {
  if (popupOf(state.popup) === null) return
  if (state.close !== undefined) await state.close()
  else await userEvent.keyboard('{Escape}')
  await until(() => popupOf(state.popup) === null)
}
