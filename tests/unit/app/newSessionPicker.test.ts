import { beforeEach, describe, expect, it, vi } from 'vitest'

const open = vi.fn(async (..._args: unknown[]) => ({ canceled: false, filePaths: ['/work/a'] }))
const message = vi.fn(async (..._args: unknown[]) => ({ response: 0 }))
const window = { webContents: { send: vi.fn() } }
vi.mock('electron', () => ({
  dialog: { showOpenDialog: open, showMessageBox: message },
  BrowserWindow: { fromWebContents: () => window },
}))

const { localWindow, newSessionFromMenu, pickFolderOver } = await import('../../../src/main/app/newSessionPicker')
const titleShown = (): unknown => (open.mock.calls.at(-1)?.[1] as { title?: string }).title
type Window = Parameters<typeof newSessionFromMenu>[0]['window']
type Sender = Parameters<typeof pickFolderOver>[0]

describe('the window of a session the menu starts', () => {
  const behindRemote = async (is: { visible: boolean; minimized?: boolean }): Promise<string[]> => {
    const did: string[] = []
    const last = {
      isVisible: () => is.visible, isMinimized: () => is.minimized === true,
      show: () => { did.push('show') }, restore: () => { did.push('restore') }, focus: () => { did.push('focus') },
    } as unknown as Window
    await expect(localWindow({ front: () => ({}) as never, frontLocal: () => last, create: vi.fn() })).resolves.toBe(last)
    return did
  }

  it('comes forward from behind a remote window, out of the Dock too', async () => {
    expect(await behindRemote({ visible: true })).toEqual(['focus'])
    expect(await behindRemote({ visible: false, minimized: true })).toEqual(['restore', 'focus'])
  })

  it('is never put on the screen by a test run, which keeps its windows off it', async () => {
    expect(await behindRemote({ visible: false })).toEqual([])
  })
})

describe('the folder picker', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('names no agent the person did not choose', async () => {
    await pickFolderOver({} as Sender, undefined)
    expect(titleShown()).toBe('Start a session in…')
    await pickFolderOver({} as Sender, undefined, 'Choose a folder')
    expect(titleShown()).toBe('Choose a folder')
  })

  it('answers with the preset in a test run, without a dialog', async () => {
    expect(await pickFolderOver({} as Sender, '/preset')).toBe('/preset')
    expect(open).not.toHaveBeenCalled()
  })

  it('File > New Session in Folder tells the window which started', async () => {
    const newSessionInFolder = vi.fn(async () => ({ ptyId: 'p1' }))
    await newSessionFromMenu({ window: window as unknown as Window, service: { newSessionInFolder } as never, provider: 'antigravity' })
    expect(titleShown()).toBe('Start Antigravity in…')
    expect(newSessionInFolder).toHaveBeenCalledWith('/work/a', { provider: 'antigravity' })
    expect(window.webContents.send).toHaveBeenCalledWith(expect.any(String), { ptyId: 'p1' })
    expect(message).not.toHaveBeenCalled()
  })

  it('File > New Session in Folder shows why a session did not start', async () => {
    const newSessionInFolder = vi.fn(async () => { throw new Error('That agent is switched off') })
    await newSessionFromMenu({ window: window as unknown as Window, service: { newSessionInFolder }, provider: 'claude' })
    expect(message).toHaveBeenCalledWith(window, expect.objectContaining({ type: 'error', message: 'Could not start a session', detail: 'That agent is switched off' }))
  })
})
