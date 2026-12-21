import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { connect, Server, Socket, type AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IPC, type IpcKey } from '@shared/ipc/contract'
import { applyChatPush, chatPush } from '@shared/chatPush'
import { emptyChatState, type ChatPush, type ChatState } from '@shared/domain/chat'
import type { RemoteClientInfo } from '@shared/domain/remote'
import { log } from '../../src/main/log/logger'
import { at } from '../contract/must'
import { asSessionId, terminalRef } from '@shared/domain/ids'
import { SessionResolver } from '../../src/main/sessions/sessionResolver'
import { VsCodeService } from '../../src/main/vscode/vscodeService'
import type { SessionStore } from '../../src/main/store/sessionStore'
import type { PtyManager } from '../../src/main/pty/ptyManager'
import type { ThemeState } from '@shared/api'
import type { PersistedPane } from '@shared/domain/tabs'
import type { WindowLayoutRecord } from '../../src/main/windows/sessionLayoutStore'
import { encodeFrame, encodeHandshakeFrame, FrameDecoder } from '../../src/main/remote/frames'
import { contractHash, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../../src/main/remote/protocol'
import { RemoteServer, type RemoteServerDeps } from '../../src/main/remote/remoteServer'
import { VirtualContentsRegistry } from '../../src/main/remote/virtualContents'
import { createDispatcher, type Handlers, type Listeners } from '../../src/main/ipc/registrar'
import { WindowAttachments } from '../../src/main/windows/windowAttachments'
import { broadcast, registerBroadcastTargets } from '../../src/main/windows/broadcast'

vi.mock('electron', () => ({
  ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  BrowserWindow: { getAllWindows: () => [] },
}))

const VERSION = '1.36.0'

/** A client written to the protocol: frames in, frames out. */
class Client {
  readonly messages: ServerMessage[] = []
  closed = false
  private readonly decoder = new FrameDecoder()
  private constructor(private readonly socket: Socket) {
    socket.on('data', (chunk: Buffer) => { this.messages.push(...(this.decoder.push(chunk) as ServerMessage[])) })
    socket.on('close', () => { this.closed = true })
    socket.on('error', () => {})
  }

  static async open(path: string): Promise<Client> {
    const socket = connect(path)
    await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
    return new Client(socket)
  }

  pause(): void { this.socket.pause() }
  resume(): void { this.socket.resume() }
  send(message: ClientMessage): void { this.socket.write(encodeFrame(message)) }
  sendRaw(bytes: Buffer): void { this.socket.write(bytes) }
  /** The hello and the other handshake messages travel as JSON frames (frames.ts). */
  sendHandshake(message: ClientMessage): void { this.socket.write(encodeHandshakeFrame(message)) }
  hello(over: Partial<Extract<ClientMessage, { t: 'hello' }>> = {}): void {
    this.sendHandshake({ t: 'hello', protocol: PROTOCOL_VERSION, contract: contractHash(), appVersion: VERSION, ...over })
  }

  async next(match: (m: ServerMessage) => boolean): Promise<ServerMessage> {
    return vi.waitFor(() => {
      const found = this.messages.find(match)
      if (found === undefined) throw new Error('not yet')
      return found
    })
  }

  result(id: number): Promise<ServerMessage> { return this.next((m) => m.t === 'result' && m.id === id) }
  end(): void { this.socket.destroy() }
}

describe('RemoteServer', () => {
  let home: string
  let registry: VirtualContentsRegistry
  let attachments: WindowAttachments
  let server: RemoteServer
  let clients: Client[]
  let disposeTargets: () => void

  async function boot(helloTimeoutMs = 5000, extra: Partial<RemoteServerDeps> = {}): Promise<void> {
    registry = new VirtualContentsRegistry()
    attachments = new WindowAttachments((id) => registry.get(id))
    const handlers: Partial<Handlers> = {
      activeTabs: () => [],
      focusTab: () => false,
      checkConflict: () => { throw new Error('boom: it broke') },
      settingsSet: () => { throw new Error('a local handler must never run remotely') },
    }
    const listeners: Partial<Listeners> = {
      ptyAttach: (e, id) => { attachments.attach(e.sender.id, id) },
    }
    server = new RemoteServer({
      homeDir: home, host: 'work-box', appVersion: VERSION, registry, layouts: () => [], helloTimeoutMs,
      pairing: { required: () => false, code: () => '' }, turnOff: () => {}, ...extra,
    })
    server.attachDispatcher(createDispatcher(handlers, listeners))
    disposeTargets = registerBroadcastTargets(() => registry.list())
    await server.start()
  }

  async function client(): Promise<Client> {
    const c = await Client.open(server.socketPath)
    clients.push(c)
    return c
  }

  async function greeted(): Promise<Client> {
    const c = await client()
    c.hello()
    await c.next((m) => m.t === 'welcome')
    return c
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'apiary-remote-'))
    clients = []
  })
  afterEach(async () => {
    for (const c of clients) c.end()
    disposeTargets()
    await server.stop()
    rmSync(home, { recursive: true, force: true })
  })

  it('drops ptyData for a congested connection, still answers, and resyncs each pty once on drain', async () => {
    const resync = vi.fn<(id: string) => void>()
    await boot(5000, { resyncPty: resync })
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    await vi.waitFor(() => { expect(registry.list()).toHaveLength(1) })
    const window = at(registry.list(), 0)
    c.pause()
    const chunk = 'x'.repeat(1 << 20)
    const sent = 60
    for (let i = 0; i < sent; i++) window.send(IPC.ptyData.channel, i % 2 === 0 ? 'pty-a' : 'pty-b', chunk)
    // Congested now: more output is dropped, but a call is still answered.
    c.send({ t: 'layouts', id: 7 })
    c.resume()
    await c.next((m) => m.t === 'layouts' && m.id === 7)
    await vi.waitFor(() => { expect(resync).toHaveBeenCalledTimes(2) })
    expect(c.messages.filter((m) => m.t === 'event').length).toBeLessThan(sent)
    expect(resync.mock.calls.map((call) => call[0]).sort()).toEqual(['pty-a', 'pty-b'])
  })

  describe('a congested socket', () => {
    const push = (session: string, seq: number): unknown => ({ kind: 'delta', sessionId: session, previousSessionId: null, base: seq - 1, seq, changes: {} })
    const chats = (c: Client): number[] => c.messages.flatMap((m) => (m.t === 'event' && m.channel === IPC.chatChanged.channel ? [(m.args[0] as { seq: number }).seq] : []))

    // Every socket in this process reports full buffers; `written` lets a test emit the drain.
    const written = new Set<Socket>()
    const spies: { mockRestore: () => void }[] = []
    const uncongest = (): void => { for (const spy of spies.splice(0)) spy.mockRestore() }
    function congest(length: () => number): void {
      const original: unknown = Reflect.get(Socket.prototype, 'write')
      if (typeof original !== 'function') throw new Error('Socket.write is gone')
      spies.push(vi.spyOn(Socket.prototype, 'write').mockImplementation(function (this: Socket, ...args: unknown[]) {
        written.add(this)
        Reflect.apply(original, this, args)
        return false
      }))
      spies.push(vi.spyOn(Socket.prototype, 'writableLength', 'get').mockImplementation(length))
    }

    afterEach(() => { uncongest(); written.clear() })

    it('sends one chatChanged per session on drain, in order of first hold', async () => {
      await boot()
      const c = await greeted()
      c.send({ t: 'open', w: 1 })
      await vi.waitFor(() => { expect(registry.list()).toHaveLength(1) })
      const window = at(registry.list(), 0)
      congest(() => 0)
      window.send(IPC.chatChanged.channel, push('s1', 1))
      for (let seq = 2; seq <= 6; seq++) window.send(IPC.chatChanged.channel, push(seq % 2 === 0 ? 's2' : 's1', seq))
      window.send(IPC.chatLifecycle.channel, { kind: 'started' })
      await vi.waitFor(() => { expect(c.messages.some((m) => m.t === 'event' && m.channel === IPC.chatLifecycle.channel)).toBe(true) })
      expect(chats(c)).toEqual([1])
      uncongest()
      for (const socket of written) socket.emit('drain')
      await vi.waitFor(() => { expect(chats(c)).toEqual([1, 6, 5]) })
    })

    /** What a window that applies every chat push it gets ends up showing. */
    const shown = (c: Client, from: ChatState | null): ChatState | 'refetch' | null => c.messages.reduce<ChatState | 'refetch' | null>(
      (state, m) => (m.t === 'event' && m.channel === IPC.chatChanged.channel && state !== 'refetch' ? applyChatPush(state, m.args[0] as ChatPush) : state), from)

    async function heldThenDrained(pushes: ChatPush[]): Promise<Client> {
      await boot()
      const c = await greeted()
      c.send({ t: 'open', w: 1 })
      await vi.waitFor(() => { expect(registry.list()).toHaveLength(1) })
      const window = at(registry.list(), 0)
      congest(() => 0)
      window.send(IPC.chatLifecycle.channel, { kind: 'started' })
      for (const p of pushes) window.send(IPC.chatChanged.channel, p)
      uncongest()
      for (const socket of written) socket.emit('drain')
      c.send({ t: 'layouts', id: 1 })
      await c.next((m) => m.t === 'layouts')
      return c
    }
    const S1 = asSessionId('11111111-1111-4111-8111-111111111111')
    const idle: ChatState = { ...emptyChatState(S1), status: 'idle', seq: 1 }
    const busy: ChatState = { ...idle, seq: 2, status: 'busy', turnStartedAt: 5 }
    const typing: ChatState = { ...busy, seq: 3, streaming: { text: 'hi', thinking: false, thinkingSince: null, thinkingTokens: null } }

    it('leaves the window on the newest state when several changes to a chat were held', async () => {
      const c = await heldThenDrained([chatPush(idle, busy), chatPush(busy, typing)])
      expect(chats(c)).toEqual([3])
      expect(shown(c, idle)).toEqual(typing)
    })

    it('still delivers a whole state the window asked for when a change to it is held after it', async () => {
      const c = await heldThenDrained([{ kind: 'full', state: busy }, chatPush(busy, typing)])
      expect(shown(c, null)).toEqual(typing)
    })

    it('closes a connection whose queue passes 32 MB', async () => {
      await boot()
      const c = await greeted()
      c.send({ t: 'open', w: 1 })
      await vi.waitFor(() => { expect(registry.list()).toHaveLength(1) })
      congest(() => 33 * 1024 * 1024)
      at(registry.list(), 0).send(IPC.chatLifecycle.channel, { kind: 'started' })
      await vi.waitFor(() => { expect(c.closed).toBe(true) })
    })
  })

  it('ignores an open past 32 windows on one connection', async () => {
    await boot()
    const c = await greeted()
    for (let w = 1; w <= 33; w++) c.send({ t: 'open', w })
    c.send({ t: 'layouts', id: 1 })
    await c.next((m) => m.t === 'layouts')
    await vi.waitFor(() => { expect(server.clients()[0]?.windows).toBe(32) })
  })

  it('sends the windows the work machine shows or would restore, never a stale record of one that never reported a layout', async () => {
    // The work machine's file when the bug was seen: windows 10, 12 and 15 open with tabs, and a
    // leftover record for 19, which never reported a layout (`hasLayout: false`, no panes).
    const tab = (key: string): PersistedPane => ({ id: 'col-1', activeTab: key, tabs: [{ key, view: 'transcript', shells: [], activeShell: null }] })
    const record = (number: number, panes: PersistedPane[], hasLayout = true): WindowLayoutRecord => ({
      number, layout: { preset: panes.length > 1 ? 'halves-h' : 'single', panes }, live: [], bounds: { x: 0, y: 0, width: 1400, height: 900 }, hasLayout,
    })
    const emptiedOpen = record(21, [{ id: 'col-1', activeTab: null, tabs: [] }])
    const records = [record(10, [tab('a'), tab('b')]), record(12, [tab('c')]), record(15, [tab('d'), tab('e')]), record(19, [], false), emptiedOpen]
    await boot(5000, { layouts: () => records, openWindows: () => new Set([10, 12, 15, 21]) })
    const c = await greeted()
    c.send({ t: 'layouts', id: 3 })
    const reply = await c.next((m) => m.t === 'layouts' && m.id === 3)
    expect(reply.t === 'layouts' && reply.windows.map((w) => w.windowNumber)).toEqual([10, 12, 15, 21])
  })

  it('welcomes a matching hello with the host name and version', async () => {
    await boot()
    const c = await client()
    c.hello()
    expect(await c.next((m) => m.t === 'welcome')).toEqual({ t: 'welcome', host: 'work-box', appVersion: VERSION })
  })

  it('refuses a version or contract mismatch, naming both versions, and closes', async () => {
    await boot()
    const a = await client()
    a.hello({ appVersion: '1.37.0' })
    expect(await a.next((m) => m.t === 'refused')).toEqual({
      t: 'refused', message: 'work-box runs Apiary 1.36.0; this machine runs 1.37.0. Update one of them.', reason: 'version',
    })
    await vi.waitFor(() => { expect(a.closed).toBe(true) })

    const b = await client()
    b.hello({ contract: 'different' })
    await b.next((m) => m.t === 'refused')
    await vi.waitFor(() => { expect(b.closed).toBe(true) })
  })

  it('closes a connection that sends no hello in time', async () => {
    await boot(50)
    const c = await client()
    await vi.waitFor(() => { expect(c.closed).toBe(true) })
    expect(c.messages).toEqual([])
  })

  it('refuses a local-scoped key and an unknown key, and runs neither', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'invoke', id: 1, w: 1, key: 'settingsSet', args: [{}] })
    c.send({ t: 'invoke', id: 2, w: 1, key: 'nonsense' as string as IpcKey, args: [] })
    expect(await c.result(1)).toEqual({ t: 'result', id: 1, ok: false, message: 'Not allowed remotely' })
    expect(await c.result(2)).toEqual({ t: 'result', id: 2, ok: false, message: 'Not allowed remotely' })
  })

  describe('resolve', () => {
    const terminal = terminalRef('new:1', true)
    let dir: string
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'apiary-resolve-'))
      writeFileSync(join(dir, 'notes.md'), 'x')
    })
    afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

    async function bootResolving(): Promise<Client> {
      const pty = { getCwd: () => dir } as unknown as PtyManager
      await boot(5000, { vscode: new VsCodeService({ resolver: new SessionResolver({ store: {} as SessionStore, pty }), vsCodePath: null, homeDir: dir }) })
      const c = await greeted()
      c.send({ t: 'open', w: 1 })
      return c
    }
    const answer = async (c: Client, id: number): Promise<ServerMessage> => c.next((m) => m.t === 'resolved' && m.id === id)

    it('answers the folder of a session and the file a mention names, with its line', async () => {
      const c = await bootResolving()
      c.send({ t: 'resolve', id: 1, w: 1, what: 'session-folder', terminal })
      c.send({ t: 'resolve', id: 2, w: 1, what: 'mentioned-file', terminal, mention: 'notes.md:4' })
      expect(await answer(c, 1)).toEqual({ t: 'resolved', id: 1, ok: true, path: dir })
      expect(await answer(c, 2)).toEqual({ t: 'resolved', id: 2, ok: true, path: expect.stringMatching(/notes\.md$/) as string, line: 4 })
    })

    it('refuses a mention outside the session folder and bad arguments', async () => {
      const c = await bootResolving()
      c.send({ t: 'resolve', id: 1, w: 1, what: 'mentioned-file', terminal, mention: '/etc/hosts' })
      c.send({ t: 'resolve', id: 2, w: 1, what: 'mentioned-file', terminal, mention: 7 as never })
      c.send({ t: 'resolve', id: 3, w: 1, what: 'session-folder', terminal: 42 as never })
      expect(await answer(c, 1)).toMatchObject({ ok: false, message: expect.stringContaining('only files in') as string })
      expect(await answer(c, 2)).toEqual({ t: 'resolved', id: 2, ok: false, message: 'Invalid request.' })
      expect(await answer(c, 3)).toEqual({ t: 'resolved', id: 3, ok: false, message: 'Invalid request.' })
    })

    it('still refuses a plain invoke of openInVsCode and openMentionedFile', async () => {
      const c = await bootResolving()
      c.send({ t: 'invoke', id: 1, w: 1, key: 'openInVsCode', args: [terminal] })
      c.send({ t: 'invoke', id: 2, w: 1, key: 'openMentionedFile', args: [terminal, 'notes.md'] })
      expect(await c.result(1)).toEqual({ t: 'result', id: 1, ok: false, message: 'Not allowed remotely' })
      expect(await c.result(2)).toEqual({ t: 'result', id: 2, ok: false, message: 'Not allowed remotely' })
    })
  })

  describe('a sign-in callback a home machine relays', () => {
    it('is made on this machine for a port its terminals\' link named, and refused for any other', async () => {
      // Claude's callback server, on this machine's localhost.
      const claude = createServer((req, res) => { res.writeHead(302, { location: `https://done.example${req.url ?? ''}` }).end() })
      await new Promise<void>((r) => { claude.listen(0, '127.0.0.1', r) })
      const port = (claude.address() as AddressInfo).port
      try {
        await boot(5000, { callbacks: { allows: (p) => p === port } })
        const c = await greeted()
        c.send({ t: 'open', w: 1 })
        c.send({ t: 'callback', id: 1, w: 1, port, path: '/callback?code=abc' })
        c.send({ t: 'callback', id: 2, w: 1, port: 22, path: '/' })
        expect(await c.result(1)).toEqual({ t: 'result', id: 1, ok: true, value: { status: 302, location: 'https://done.example/callback?code=abc', contentType: null, body: '' } })
        expect(await c.result(2)).toMatchObject({ t: 'result', id: 2, ok: false, message: 'That is not the callback of a link this machine opened.' })
      } finally {
        claude.close()
      }
    })
  })

  it('refuses bad arguments with the contract guard', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'invoke', id: 1, w: 1, key: 'checkConflict', args: [42] })
    expect(await c.result(1)).toEqual({ t: 'result', id: 1, ok: false, message: 'Invalid request.' })
  })

  it('returns a handler value, and a thrown error as its message without a stack', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'invoke', id: 1, w: 1, key: 'activeTabs', args: [] })
    c.send({ t: 'invoke', id: 2, w: 1, key: 'checkConflict', args: ['s1'] })
    expect(await c.result(1)).toEqual({ t: 'result', id: 1, ok: true, value: [] })
    expect(await c.result(2)).toEqual({ t: 'result', id: 2, ok: false, message: 'boom: it broke' })
  })

  it('sends ptyData only to the window that attached the pty', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'open', w: 2 })
    c.send({ t: 'send', w: 1, key: 'ptyAttach', args: ['pty-a'] })
    await vi.waitFor(() => { expect(attachments.isAttached('pty-a')).toBe(true) })
    attachments.sendTo('pty-a', IPC.ptyData, 'pty-a', 'hello')
    const event = await c.next((m) => m.t === 'event')
    expect(event).toEqual({ t: 'event', w: 1, channel: IPC.ptyData.channel, args: ['pty-a', 'hello'] })
    expect(c.messages.filter((m) => m.t === 'event')).toHaveLength(1)
  })

  it('broadcasts a remote-scoped event to every window and a local-scoped one to none', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'open', w: 2 })
    await vi.waitFor(() => { expect(registry.list()).toHaveLength(2) })
    broadcast(IPC.themeChanged, {} as ThemeState)
    broadcast(IPC.treeChanged)
    await vi.waitFor(() => { expect(c.messages.filter((m) => m.t === 'event')).toHaveLength(2) })
    expect(c.messages.filter((m) => m.t === 'event').map((m) => m.t === 'event' ? [m.w, m.channel] : [])).toEqual([
      [1, IPC.treeChanged.channel], [2, IPC.treeChanged.channel],
    ])
  })

  it('destroys a connection\'s windows and detaches them when it ends', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    c.send({ t: 'send', w: 1, key: 'ptyAttach', args: ['pty-a'] })
    await vi.waitFor(() => { expect(attachments.isAttached('pty-a')).toBe(true) })
    const [win] = registry.list()
    c.end()
    await vi.waitFor(() => { expect(registry.list()).toEqual([]) })
    expect(win?.isDestroyed()).toBe(true)
    attachments.sendTo('pty-a', IPC.ptyData, 'pty-a', 'late')
    expect(attachments.isAttached('pty-a')).toBe(false)
  })

  it('makes the directory 0700 and the socket 0600, and replaces a stale socket file', async () => {
    mkdirSync(join(home, '.apiary'), { mode: 0o755 })
    writeFileSync(join(home, '.apiary', 'remote.sock'), 'stale')
    await boot()
    expect(statSync(join(home, '.apiary')).mode & 0o777).toBe(0o700)
    expect(statSync(server.socketPath).mode & 0o777).toBe(0o600)
    expect(statSync(server.socketPath).isSocket()).toBe(true)
    await greeted()
  })

  it('does not take the socket of another Apiary that answers on it', async () => {
    await boot()
    const second = new RemoteServer({
      homeDir: home, host: 'dev-box', appVersion: VERSION, registry: new VirtualContentsRegistry(), layouts: () => [],
      pairing: { required: () => false, code: () => '' }, turnOff: () => {},
    })
    await expect(second.start()).rejects.toThrow('Another Apiary on this computer already serves remote access.')
    await greeted()
  })

  it('reports off, then failed with the sentence after a refused start, then listening once a start succeeds', async () => {
    await boot()
    const second = new RemoteServer({
      homeDir: home, host: 'dev-box', appVersion: VERSION, registry: new VirtualContentsRegistry(), layouts: () => [],
      pairing: { required: () => false, code: () => '' }, turnOff: () => {},
    })
    const heard: string[] = []
    second.subscribeState((s) => { heard.push(s.state) })
    expect(second.serverState()).toEqual({ state: 'off' })
    await expect(second.start()).rejects.toThrow()
    expect(second.serverState()).toEqual({ state: 'failed', message: 'Another Apiary on this computer already serves remote access.' })
    await server.stop()
    await second.start()
    expect(second.serverState()).toEqual({ state: 'listening' })
    await second.stop()
    expect(second.serverState()).toEqual({ state: 'off' })
    expect(heard).toEqual(['failed', 'listening', 'off'])
  })

  it('stop closes live connections and removes the socket', async () => {
    await boot()
    const c = await greeted()
    c.send({ t: 'open', w: 1 })
    await vi.waitFor(() => { expect(registry.list()).toHaveLength(1) })
    await server.stop()
    await vi.waitFor(() => { expect(c.closed).toBe(true) })
    expect(existsSync(server.socketPath)).toBe(false)
    expect(registry.list()).toEqual([])
  })

  describe('who is connected', () => {
    it('lists a client from its hello and drops it on close, with an event each time', async () => {
      await boot()
      const heard: RemoteClientInfo[][] = []
      server.subscribe((list) => { heard.push(list) })
      const a = await client()
      a.hello({ client: 'home-mac' })
      await a.next((m) => m.t === 'welcome')
      expect(server.clients()).toMatchObject([{ client: 'home-mac', windows: 0 }])
      expect(typeof server.clients()[0]?.connectedAt).toBe('number')
      const b = await client()
      b.hello({ client: 'laptop' })
      await b.next((m) => m.t === 'welcome')
      expect(server.clients().map((c) => c.client)).toEqual(['home-mac', 'laptop'])
      a.send({ t: 'open', w: 1 })
      await vi.waitFor(() => { expect(server.clients()[0]?.windows).toBe(1) })
      a.end()
      await vi.waitFor(() => { expect(server.clients().map((c) => c.client)).toEqual(['laptop']) })
      b.end()
      await vi.waitFor(() => { expect(server.clients()).toEqual([]) })
      expect(heard.map((l) => l.length)).toEqual([1, 2, 2, 1, 0])
    })

    it('does not list a client that was refused, and names one that sent no name', async () => {
      await boot()
      const bad = await client()
      bad.hello({ appVersion: '9.9.9', client: 'stranger' })
      await bad.next((m) => m.t === 'refused')
      const anon = await greeted()
      expect(server.clients().map((c) => c.client)).toEqual(['a remote machine'])
      anon.end()
    })

    it('Disconnect all closes every connection and turns remote access off', async () => {
      const turnOff = vi.fn()
      await boot(5000, { turnOff })
      const a = await greeted()
      const b = await greeted()
      server.disconnectAll()
      await vi.waitFor(() => { expect(a.closed && b.closed).toBe(true) })
      expect(turnOff).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => { expect(server.clients()).toEqual([]) })
    })
  })

  describe('connections before the hello', () => {
    it('destroys a refused connection even when the client never closes', async () => {
      await boot()
      // A client that never closes its own end: the server's side closes only if the server destroys it.
      const socket = connect({ path: server.socketPath, allowHalfOpen: true })
      socket.on('error', () => {})
      socket.on('data', () => {})
      await new Promise<void>((resolve) => { socket.once('connect', resolve) })
      const info = vi.spyOn(log, 'info')
      try {
        socket.write(encodeHandshakeFrame({ t: 'hello', protocol: PROTOCOL_VERSION, contract: contractHash(), appVersion: '9.9.9' }))
        await vi.waitFor(() => { expect(info).toHaveBeenCalledWith('remote', 'connection closed') })
      } finally {
        info.mockRestore()
        socket.destroy()
      }
    })

    it('drops a connection that sends a V8 frame before the hello, and never decodes it', async () => {
      await boot()
      const c = await client()
      c.send({ t: 'hello', protocol: PROTOCOL_VERSION, contract: contractHash(), appVersion: VERSION })
      await vi.waitFor(() => { expect(c.closed).toBe(true) })
      expect(c.messages).toEqual([])
      expect(server.clients()).toEqual([])
    })

    it('still reads V8 frames after the hello, even in the same chunk', async () => {
      await boot()
      const c = await client()
      const hello: ClientMessage = { t: 'hello', protocol: PROTOCOL_VERSION, contract: contractHash(), appVersion: VERSION }
      c.sendRaw(Buffer.concat([encodeHandshakeFrame(hello), encodeFrame({ t: 'open', w: 1 })]))
      await vi.waitFor(() => { expect(server.clients()).toEqual([expect.objectContaining({ windows: 1 })]) })
    })
  })

  describe('start and stop', () => {
    const listening = (): boolean => existsSync(server.socketPath)

    it('on, off, on, off in quick succession ends with no listener', async () => {
      await boot()
      await server.stop()
      const calls = [server.start(), server.stop(), server.start(), server.stop()]
      await Promise.all(calls)
      expect(listening()).toBe(false)
      await expect(Client.open(server.socketPath)).rejects.toThrow()
    })

    it('on, off, on ends listening, once', async () => {
      await boot()
      await server.stop()
      await Promise.all([server.start(), server.stop(), server.start()])
      const c = await greeted()
      expect(c.messages).toHaveLength(1)
    })

    it('a failed listen does not block the next start', async () => {
      await boot()
      await server.stop()
      // listen itself fails, after the server object exists (the old code kept that dead server and
      // treated every later start as already listening).
      const listen = vi.spyOn(Server.prototype, 'listen').mockImplementationOnce(function (this: Server) {
        process.nextTick(() => this.emit('error', Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' })))
        return this
      })
      await expect(server.start()).rejects.toThrow('EADDRINUSE')
      listen.mockRestore()
      await server.start()
      await greeted()
    })
  })

  describe('the pairing code', () => {
    const CODE = 'KMNP2345'
    const pairing = { required: () => true, code: () => CODE }

    it('is required, then refused when missing or wrong, then accepted when right', async () => {
      await boot(5000, { pairing })
      const missing = await client()
      missing.hello()
      expect(await missing.next((m) => m.t === 'refused')).toMatchObject({ t: 'refused', reason: 'pairing-required' })
      const wrong = await client()
      wrong.hello({ pairing: 'WXYZ-6789' })
      expect(await wrong.next((m) => m.t === 'refused')).toMatchObject({ t: 'refused', reason: 'pairing-wrong' })
      expect(server.clients()).toEqual([])
      const right = await client()
      right.hello({ pairing: 'kmnp-2345' })
      expect(await right.next((m) => m.t === 'welcome')).toMatchObject({ t: 'welcome', host: 'work-box' })
      expect(server.clients()).toHaveLength(1)
    })

    it('asks for nothing while the setting is off', async () => {
      await boot(5000, { pairing: { required: () => false, code: () => CODE } })
      await greeted()
      expect(server.clients()).toHaveLength(1)
    })

    it('refuses everything for a minute after 5 wrong codes, then accepts a right one again', async () => {
      let now = 1_000_000
      await boot(5000, { pairing, now: () => now })
      const reasons: unknown[] = []
      for (let i = 0; i < 6; i++) {
        const c = await client()
        c.hello({ pairing: 'WXYZ6789' })
        const refused = await c.next((m) => m.t === 'refused')
        reasons.push(refused.t === 'refused' ? refused.reason : null)
        now += 1000
      }
      expect(reasons).toEqual(['pairing-wrong', 'pairing-wrong', 'pairing-wrong', 'pairing-wrong', 'pairing-wrong', 'rate-limited'])
      const during = await client()
      during.hello({ pairing: CODE })
      expect(await during.next((m) => m.t === 'refused')).toMatchObject({ reason: 'rate-limited' })
      now += 61_000
      const after = await client()
      after.hello({ pairing: CODE })
      expect(await after.next((m) => m.t === 'welcome')).toMatchObject({ t: 'welcome' })
    })

    it('never writes the code, right or wrong, to the log', async () => {
      const lines: string[] = []
      const capture = (...args: unknown[]): void => { lines.push(JSON.stringify(args)) }
      const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(log, level).mockImplementation(capture))
      try {
        await boot(5000, { pairing })
        const wrong = await client()
        wrong.hello({ pairing: 'WXYZ6789' })
        await wrong.next((m) => m.t === 'refused')
        const right = await client()
        right.hello({ pairing: CODE })
        await right.next((m) => m.t === 'welcome')
        expect(lines.length).toBeGreaterThan(0)
        for (const line of lines) {
          expect(line).not.toContain(CODE)
          expect(line).not.toContain('WXYZ6789')
        }
      } finally {
        for (const spy of spies) spy.mockRestore()
      }
    })
  })
})
