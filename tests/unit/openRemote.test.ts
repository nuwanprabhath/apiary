import { describe, expect, it, vi } from 'vitest'
import { openRemoteHost } from '../../src/main/app/openRemote'
import type { RemoteClientService } from '../../src/main/remote/remoteClientService'

const showMessageBox = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('electron', () => ({ app: {}, BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox } }))

describe('File → Open Remote Session → a host', () => {
  it('chosen twice while connecting is one attempt with one failure message, and can be chosen again after', async () => {
    let fail!: (error: Error) => void
    const connect = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject }))
    const client = { connect } as unknown as RemoteClientService
    openRemoteHost(client, 'work-box')
    openRemoteHost(client, 'work-box')
    expect(connect).toHaveBeenCalledTimes(1)
    fail(new Error('nope'))
    await vi.waitFor(() => { expect(showMessageBox).toHaveBeenCalledTimes(1) })
    await vi.waitFor(() => { openRemoteHost(client, 'work-box'); expect(connect).toHaveBeenCalledTimes(2) })
  })
})
