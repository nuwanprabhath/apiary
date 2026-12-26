import { test, expect, type Page } from '@playwright/test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { importAll, type Harness } from '../../../../tests/e2e/helpers'
import { closeWithLog, launchWithAgents, stage, worrying } from './agents'
import { note, shot } from './lib'

/**
 * One app joined to itself as a "work machine": `os.homedir()` is a throwaway folder, so the socket is
 * never the maintainer's own, and `ssh` is a script that links that socket. A short path: a socket's holds 104 characters.
 */
function selfRemote() {
  const dir = realpathSync(mkdtempSync('/tmp/ra-'))
  const [home, bin] = [join(dir, 'h'), join(dir, 'bin')]
  for (const d of [home, bin]) mkdirSync(d)
  const [preload, sshConfig, ssh] = [join(dir, 'home.cjs'), join(dir, 'config'), join(bin, 'ssh')]
  writeFileSync(preload, `require('node:os').homedir = () => ${JSON.stringify(home)}; require('node:module').syncBuiltinESMExports()\n`)
  writeFileSync(sshConfig, 'Host work-laptop\n  HostName work-laptop.example.com\n')
  writeFileSync(ssh, `#!/bin/bash
prev=
for a in "$@"; do
  case "$prev$a" in
    -L*:*) ln -sf "\${a#*:}" "\${a%%:*}"; exec sleep 120;;
    printf) printf %s ${home}; exit 0;;
    "sh -c"*) echo ready; exit 0;;
  esac
  prev=; [ "$a" = -L ] && prev=-L
done
exit 1
`)
  chmodSync(ssh, 0o755)
  return { dir, home, bin, sshConfig, preload }
}

/** The folder picker answers `picked`, and what a native message would say is kept: neither is shown. */
const stubDialogs = (h: Harness, picked: string) => h.app.evaluate(({ dialog }, folder) => {
  const said: string[] = []
  Object.assign(globalThis, { said })
  dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [folder] })) as never
  dialog.showMessageBox = ((_w: unknown, o: { message: string; detail: string }) => { said.push(`${o.message}: ${o.detail}`); return Promise.resolve({ response: 0 }) }) as never
}, picked)
const said = (h: Harness): Promise<string[]> => h.app.evaluate(() => (globalThis as unknown as { said: string[] }).said)
const start = (h: Harness, id: string) => h.app.evaluate(({ Menu }, wanted) => { (Menu.getApplicationMenu()?.getMenuItemById(wanted)?.click as () => void)() }, `new-session-in-folder${id === '' ? '' : `-${id}`}`)
const savedTabs = (h: Harness): number => {
  const file = join(h.home, 'userdata', 'session-layout.json')
  if (!existsSync(file)) return 0
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { windows: { layout: { panes: { tabs: unknown[] }[] } }[] }
  return saved.windows.flatMap((w) => w.layout.panes).flatMap((pane) => pane.tabs).length
}
const tabs = (p: Page) => p.getByTestId('session-tab')

test('File > New Session in Folder starts here, never in the remote window in front of it', async () => {
  test.setTimeout(180_000)
  const s = stage()
  const r = selfRemote()
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-drive-folder-')))
  const h = await launchWithAgents(s, ['codex', 'opencode', 'antigravity'], { electronArgs: ['-r', r.preload], sshConfig: r.sshConfig })
  const p = h.page
  try {
    writeFileSync(join(h.home, '.bash_profile'), `export PATH="${r.bin}:$PATH"\n`)
    const home = await h.app.evaluate(() => (process as unknown as { getBuiltinModule: (n: string) => { homedir: () => string } }).getBuiltinModule('os').homedir())
    if (home !== r.home || home === homedir()) throw new Error('the throwaway home is not in use')
    await stubDialogs(h, work)
    await importAll(p)
    let here = 0
    for (const id of ['claude', 'antigravity', 'codex', 'opencode']) {
      await start(h, id)
      await expect(tabs(p)).toHaveCount(++here)
    }
    // The window over there opens with the tabs this one has reported, half a second after the last changed.
    await expect.poll(() => savedTabs(h)).toBe(here)
    await p.evaluate(() => window.apiary.settingsGet().then((now) => window.apiary.settingsSet({ ...now, remoteAccess: true })))
    await expect.poll(() => existsSync(join(r.home, '.apiary', 'remote.sock'))).toBe(true)
    await (await h.app.browserWindow(p)).evaluate((w: { webContents: { send: (c: string) => void } }) => { w.webContents.send('apiary:open-remote-dialog') })
    await p.getByTestId('remote-host').fill('work-laptop')
    const opening = h.app.waitForEvent('window')
    await p.getByTestId('remote-connect').click()
    const remote = await opening
    await expect(remote.getByTestId('sidebar')).toBeVisible()
    await expect(tabs(remote)).toHaveCount(here)
    // Nothing is focused off-screen, so the app is told what a click on the window would tell it.
    await (await h.app.browserWindow(remote)).evaluate((w: { emit: (e: string) => void }) => { w.emit('focus') })
    await start(h, 'codex')
    await expect(tabs(p)).toHaveCount(here + 1)
    await expect(tabs(remote)).toHaveCount(here)
    await shot(p, '1-here')
    await shot(remote, '1-remote')
    // With no window of this machine left, one is made.
    await (await h.app.browserWindow(p)).evaluate((w: { destroy: () => void }) => { w.destroy() })
    const another = h.app.waitForEvent('window')
    await start(h, 'opencode')
    h.page = await another
    await expect(tabs(h.page)).toHaveCount(1)
    await expect(tabs(remote)).toHaveCount(here)
    await shot(h.page, '2-made')
    rmSync(work, { recursive: true, force: true })
    await start(h, 'codex')
    await expect.poll(() => said(h)).toEqual([`Could not start a session: Folder does not exist: ${work}`])
  } finally {
    note('worrying', worrying(await closeWithLog(h, 'remote')))
    s.remove()
    for (const d of [r.dir, work]) rmSync(d, { recursive: true, force: true })
  }
})

test('File > New Session in Folder says when Claude was not found', async () => {
  const s = stage()
  const h = await launchWithAgents(s, [], { claudeBin: join(tmpdir(), 'apiary-drive-no-such', 'claude') })
  try {
    await expect(h.page.getByTestId('agent-here-settings-claude')).toHaveText('Set it up')
    await shot(h.page, '3-nothing-found')
    await stubDialogs(h, tmpdir())
    await start(h, '')
    await expect.poll(() => said(h)).toEqual(['Could not start a session: Claude was not found'])
  } finally { await h.close(); s.remove() }
})
