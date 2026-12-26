import { test, expect, type Page } from '@playwright/test'
import { importAll, relaunchApiary, sidebarSession } from '../../../../tests/e2e/helpers'
import { closeWithLog, folder, launchWithAgents, openSettings, stage, worrying } from './agents'
import { note, shot } from './lib'

/** Codex and OpenCode, the preview agents, on stand-ins that act the turns of `agents.ts`'s stage. */
const say = async (p: Page, text: string): Promise<void> => {
  await p.getByTestId('composer-input').fill(text)
  await p.getByTestId('composer-input').press('Enter')
}
const ASKS = [
  { say: 'I will run the tests. ' },
  { askPermission: { does: 'run', subject: 'npm test' }, offersAlways: true, onAllow: [{ tool: { does: 'run', subject: 'npm test' }, result: '12 passed' }, { say: 'Tests pass.' }], onDeny: [{ say: 'Then I leave it.' }] },
] as never

test('Codex and OpenCode are switched on as previews, chat, ask, fork where they can, and come back after a restart', async () => {
  test.setTimeout(240_000)
  const s = stage()
  const h = await launchWithAgents(s, [], { settings: { newSessionsInChat: true } })
  let p = h.page
  const timeline = () => p.getByTestId('chat-timeline')
  try {
    await importAll(p)
    await p.getByTestId('sidebar-refresh').click()
    for (const id of ['codex', 'opencode']) {
      await openSettings(h, `provider-${id}`)
      await expect(p.getByTestId(`provider-block-${id}`)).toContainText('Preview')
      await p.getByTestId(`provider-switch-${id}`).click()
      await expect(p.getByTestId(`provider-state-${id}`)).toContainText('Ready')
      await shot(p, `1-${id}-on`)
      await p.keyboard.press('Escape')
      await expect(p.getByTestId('settings-dialog')).toHaveCount(0)
    }
    for (const [id, label, fake] of [['codex', 'Codex', s.codex], ['opencode', 'OpenCode', s.openCode]] as const) {
      await folder(p, 'work-a').getByTestId('new-session-button').click()
      await p.getByRole('menuitem', { name: `New ${label} session here` }).click()
      if (id === 'codex') {
        await p.getByTestId('pending-chat-input').fill('Check the CSV export')
        await p.keyboard.press('Enter')
      } else {
        // Apiary names its session, so it opens in the real chat, with no terminal behind a first-message box.
        await expect(p.getByTestId('composer-agent')).toContainText('OpenCode')
        await expect(p.getByTestId('view-transcript')).toHaveAttribute('data-active', 'true')
        await expect(p.getByTestId('pending-chat')).toHaveCount(0)
        await expect(p.locator('[data-testid="terminal-session"]:visible')).toHaveCount(0)
        await say(p, 'Check the CSV export')
      }
      await expect(timeline()).toContainText('Heard: Check the CSV export')
      await expect(timeline()).not.toContainText('cannot tell whether this is still open elsewhere')
      fake.script([ASKS])
      await say(p, 'Run the tests')
      await expect(p.getByTestId('chat-permission')).toBeVisible()
      await shot(p, `2-${id}-asks`)
      await p.getByTestId('chat-permission').getByRole('button').first().click()
      await expect(timeline()).toContainText('Tests pass.')
      await p.getByTestId('session-tab').last().click({ button: 'right' })
      await shot(p, `3-${id}-menu`)
      if (id === 'opencode') {
        await p.getByTestId('context-menu-fork').click()
        await expect(p.getByTestId('session-tab').last()).toContainText('fork: ')
        await say(p, 'in the fork')
        await expect(timeline()).toContainText('Heard: in the fork')
        await shot(p, '4-opencode-fork')
      } else {
        await expect(p.getByTestId('context-menu-fork')).toHaveCount(0)
        await p.keyboard.press('Escape')
      }
    }
    await relaunchApiary(h)
    p = h.page
    await expect(timeline()).toContainText('Heard: in the fork')
    await say(p, 'after the restart')
    await expect(timeline()).toContainText('Heard: after the restart')
    await sidebarSession(p, 'Add worktree switcher').click()
    await p.mouse.move(0, 0)
    await p.getByTestId('composer-agent').click()
    await p.getByTestId('composer-agent-codex').click()
    await expect(p.getByTestId('handover-writing')).toHaveCount(0)
    await p.getByTestId('handover-continue').click()
    await expect(p.getByTestId('handover-message')).toBeVisible()
    await shot(p, '5-continued-in-codex')
    note('status-bar', await p.getByTestId('status-bar').innerText())
  } finally {
    note('complaints', s.complaints())
    note('worrying', worrying(await closeWithLog(h, 'agents')))
    s.remove()
  }
})
