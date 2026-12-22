import { describe, expect, it, vi } from 'vitest'
import { RemoteClientService, type ClientConnection, type RemoteClientDeps } from '../../src/main/remote/remoteClientService'
import { log } from '../../src/main/log/logger'
import { must } from './support/must'

vi.mock('electron', () => ({ ipcMain: { handle: () => {}, on: () => {} }, BrowserWindow: { getAllWindows: () => [] } }))

function service(over: Partial<RemoteClientDeps>): RemoteClientService {
  const connection = { isClosed: false, close: () => {}, layouts: () => Promise.resolve([]) }
  return new RemoteClientService({
    appVersion: '1.0.0', sshConfig: undefined,
    exec: () => Promise.resolve('/home/me\n'),
    startTunnel: () => ({ exited: new Promise<void>(() => {}), stderr: () => '', stop: () => Promise.resolve() }),
    connect: () => Promise.resolve(connection as unknown as ClientConnection),
    makeTempDir: () => Promise.resolve('/tmp/apiary-x'), removeDir: () => Promise.resolve(), socketExists: () => true,
    openWindow: () => ({ webContentsId: 1, onClosed: () => {} }), focusWindow: () => {},
    windows: { bind: () => {}, unbind: () => {}, onDisconnected: () => () => {} },
    sendStatus: () => {}, probe: () => Promise.resolve('ready'),
    ...over,
  })
}

describe('the "connect failed" log line', () => {
  it.each([
    ['home', { exec: () => Promise.reject(new Error('ssh: connect to host secret-box port 22: Operation timed out')) }, ['homeMs'], 'no-answer'],
    ['forward', { socketExists: () => false, socketWaitMs: 5, pollMs: 1 }, ['homeMs', 'forwardMs'], 'too-slow'],
    ['reach', { connect: () => Promise.reject(new Error('secret-box runs Apiary 1.0.0; this machine runs 2.0.0.')) }, ['homeMs', 'forwardMs', 'reachMs'], 'refused'],
    ['windows', { openWindow: () => { throw new Error('no window on secret-box') } }, ['homeMs', 'forwardMs', 'reachMs', 'windowsMs'], 'error'],
  ] satisfies [string, Partial<RemoteClientDeps>, string[], string][])('names the failed step (%s), each step\'s time and no host', async (step, over, timed, reason) => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    await expect(service(over).connect('secret-box')).rejects.toThrow()
    const [, , fields] = must(warn.mock.calls.find((c) => c[1] === 'connect failed'))
    expect(fields).toEqual({ step, reason, ...Object.fromEntries(timed.map((k) => [k, expect.any(Number)])) })
    expect(JSON.stringify(fields)).not.toContain('secret-box')
    warn.mockRestore()
  })
})
