import { describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import { at } from '../must'
import type { Ctx } from '../support'

const SESSION = STD.csv.id
const OTHER = STD.switcher.id

export function defineChatClauses(ctx: Ctx): void {
  const start = (id = SESSION): ReturnType<Ctx['api']['chatStart']> => ctx.api.chatStart(id, { takeOver: false })

  describe('chat', () => {
    it('a window can attach and detach the session it shows, twice over, and hear chat lifecycles, with no chat running', () => {
      ctx.api.chatAttach(SESSION)
      ctx.api.chatAttach(SESSION)
      ctx.api.chatDetach(SESSION)
      ctx.api.chatDetach(SESSION)
      expect(ctx.heard.payloads('chatLifecycle')).toEqual([])
    })

    it('has no state for a session nobody chats with, and starts one that is ready for a message', async () => {
      expect(await ctx.api.chatState(SESSION)).toBeNull()
      const started = await start()
      expect(started).toMatchObject({ sessionId: SESSION, status: 'idle', error: null, previousSessionId: null, permissions: [], live: [] })
      expect(await ctx.api.chatState(SESSION)).toMatchObject({ sessionId: SESSION, status: 'idle' })
      expect(await ctx.api.chatState(OTHER)).toBeNull()
    })

    it('starting a session that is already chatting answers the chat it has, and announces nothing more', async () => {
      await start()
      ctx.heard.reset()
      expect(await start()).toMatchObject({ sessionId: SESSION, status: 'idle' })
      expect(ctx.heard.count('chatLifecycle')).toBe(0)
    })

    it('every window hears a chat start and end, but only a window that attached the session gets its state', async () => {
      await start(OTHER)
      expect(ctx.heard.payloads('chatLifecycle')).toEqual([[{ sessionId: OTHER, previousSessionId: null, running: true }]])
      expect(ctx.heard.count('chatChanged')).toBe(0)

      ctx.api.chatAttach(SESSION)
      await start()
      expect(at(ctx.heard.payloads('chatChanged'), 0)[0]).toMatchObject({ kind: 'full', state: { sessionId: SESSION, status: 'idle' } })
      expect(ctx.heard.payloads('chatChanged').every(([p]) => (p.kind === 'full' ? p.state.sessionId : p.sessionId) === SESSION)).toBe(true)

      // Detached again, a window hears no more of it, whatever the chat does.
      ctx.api.chatDetach(SESSION)
      const heardBefore = ctx.heard.count('chatChanged')
      await ctx.api.chatSetPermissionMode(SESSION, 'plan')
      expect(ctx.heard.count('chatChanged')).toBe(heardBefore)

      await ctx.api.chatStop(OTHER)
      await ctx.api.chatStop(SESSION)
      // Each chat run ends once: a reply still in flight when the process ended must not announce it again (B21).
      const said = ctx.heard.payloads('chatLifecycle').map(([c]) => `${c.sessionId}:${String(c.running)}`)
      expect(said).toEqual([`${OTHER}:true`, `${SESSION}:true`, `${OTHER}:false`, `${SESSION}:false`])
    })

    it('reloading a session starts its chat again with the mode it had, and reloads nothing when nothing runs', async () => {
      expect(await ctx.api.sessionReload(OTHER, null)).toBe('none')
      expect(await ctx.api.chatState(OTHER)).toBeNull()
      await start()
      await ctx.api.chatSetPermissionMode(SESSION, 'plan')
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.permissionMode, { timeout: 20_000 }).toBe('plan')
      expect(await ctx.api.sessionReload(SESSION, null)).toBe('chat')
      // The new process reports its mode with its first turn, as claude does.
      await ctx.api.chatSend(SESSION, 'hello again')
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.permissionMode, { timeout: 20_000 }).toBe('plan')
      expect(await ctx.api.chatState(SESSION)).toMatchObject({ sessionId: SESSION, error: null })
      await ctx.api.chatStop(SESSION)
    })

    it('a side question with nothing in it is refused, and starts nothing', async () => {
      await expect(ctx.api.chatAside(SESSION, '   ', [])).rejects.toThrow(/question/)
      expect(await ctx.api.chatState(SESSION)).toBeNull()
    })

    it('a message sent makes the chat busy and waits in its queue until Claude reads it', async () => {
      await start()
      await ctx.api.chatSend(SESSION, 'hello there')
      const sent = await ctx.api.chatState(SESSION)
      expect(sent?.status).toBe('busy')
      expect(sent?.queued.map((q) => q.text)).toEqual(['hello there'])
    })

    it('a window that attaches a chat already running gets it whole next, then only what changed; attaching again does the same', async () => {
      await start()
      ctx.api.chatAttach(SESSION)
      await ctx.api.chatSetPermissionMode(SESSION, 'plan')
      await ctx.api.chatSetPermissionMode(SESSION, 'acceptEdits')
      const kinds = (): string[] => ctx.heard.payloads('chatChanged').map(([p]) => p.kind)
      expect(kinds()).toEqual(['full', 'delta'])
      expect(at(ctx.heard.payloads('chatChanged'), 0)[0]).toMatchObject({ kind: 'full', state: { sessionId: SESSION, permissionMode: 'plan' } })
      // A copy that fell behind attaches again (`chatStore`): the next push carries the whole state.
      ctx.api.chatAttach(SESSION)
      await ctx.api.chatSetPermissionMode(SESSION, 'plan')
      expect(kinds()).toEqual(['full', 'delta', 'full'])
    })

    it('a permission mode chosen shows at once, in the state and to a window that attached the chat', async () => {
      ctx.api.chatAttach(SESSION)
      await start()
      await ctx.api.chatSetPermissionMode(SESSION, 'plan')
      expect((await ctx.api.chatState(SESSION))?.permissionMode).toBe('plan')
      // Only the field that changed travels, with the seq it applies onto.
      const push = ctx.heard.payloads('chatChanged').at(-1)?.[0]
      expect(push).toMatchObject({ kind: 'delta', sessionId: SESSION, changes: { permissionMode: 'plan' } })
      if (push?.kind !== 'delta') throw new Error('expected a delta')
      expect(Object.keys(push.changes)).toEqual(['permissionMode'])
      expect(push.seq).toBeGreaterThan(push.base)
      expect((await ctx.api.chatState(SESSION))?.seq).toBe(push.seq)
    })

    it('accepts an interrupt, an answer to a question nobody asked, a model and an effort for a chat that is running', async () => {
      await start()
      await ctx.api.chatInterrupt(SESSION)
      await ctx.api.chatRespond(SESSION, 'no-such-request', { behavior: 'allow' })
      await ctx.api.chatSetModel(SESSION, 'haiku')
      await ctx.api.chatSetEffort(SESSION, 'high')
      expect((await ctx.api.chatState(SESSION))?.permissions).toEqual([])
    })

    it('an MCP server\'s form waits in the chat until it is answered, then the turn goes on to its end', async () => {
      await start()
      await ctx.api.chatElicitationAnswer(SESSION, 'no-such-form', { action: 'decline' })
      await ctx.api.chatSend(SESSION, 'elicit me')
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.elicitations.length ?? 0, { timeout: 20_000 }).toBe(1)
      const form = at((await ctx.api.chatState(SESSION))?.elicitations ?? [], 0)
      expect(form).toMatchObject({ serverName: 'apiary-playbooks', fields: [{ name: 'runner', title: 'runner', default: 'nuwan-runner' }] })
      await ctx.api.chatElicitationAnswer(SESSION, form.requestId, { action: 'accept', content: { runner: 'other-runner' } })
      expect((await ctx.api.chatState(SESSION))?.elicitations).toEqual([])
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.status, { timeout: 20_000 }).toBe('idle')
    })

    it('reads a running chat\'s MCP servers, and answers each action with the servers after it', async () => {
      await start()
      const first = await ctx.api.chatMcp(SESSION, { kind: 'status' })
      expect(first.servers.map((s) => [s.name, s.status, s.scope, s.transport])).toEqual([
        ['files', 'connected', 'user', 'stdio'], ['tracker', 'needs-auth', 'project', 'http'],
      ])
      expect(at(first.servers, 0)).toMatchObject({ tools: ['read', 'write'], version: '1.2.0', error: null })
      const off = await ctx.api.chatMcp(SESSION, { kind: 'toggle', server: 'files', enabled: false })
      expect(at(off.servers, 0).status).toBe('disabled')
      // claude's own reason for a refusal reaches the caller.
      await expect(ctx.api.chatMcp(SESSION, { kind: 'reconnect', server: 'files' })).rejects.toThrow(/disabled/)
      expect(at((await ctx.api.chatMcp(SESSION, { kind: 'toggle', server: 'files', enabled: true })).servers, 0).status).toBe('connected')
      const signIn = await ctx.api.chatMcp(SESSION, { kind: 'authenticate', server: 'tracker' })
      expect(signIn.signIn).toEqual({ server: 'tracker', url: 'https://auth.example.com/tracker?state=s1', callbackExpected: true })
      await expect(ctx.api.chatMcp(SESSION, { kind: 'callback', server: 'tracker', url: 'http://localhost:4567/callback' })).rejects.toThrow(/authorization code/)
      const signedIn = await ctx.api.chatMcp(SESSION, { kind: 'callback', server: 'tracker', url: 'http://localhost:4567/callback?code=abc&state=s1' })
      expect(at(signedIn.servers, 1).status).toBe('connected')
      expect(at((await ctx.api.chatMcp(SESSION, { kind: 'clear-auth', server: 'tracker' })).servers, 1).status).toBe('needs-auth')
      await expect(ctx.api.chatMcp(SESSION, { kind: 'reconnect', server: 'nope' })).rejects.toThrow(/not found/)
    })

    it('refuses an MCP request it cannot read', async () => {
      await start()
      await expect(ctx.api.chatMcp(SESSION, { kind: 'toggle', server: 'files' } as never)).rejects.toThrow()
      await expect(ctx.api.chatMcp(SESSION, { kind: 'callback', server: 'files', url: 'javascript:alert(1)' })).rejects.toThrow()
    })

    it('stops one background task, and refuses a task the chat does not have', async () => {
      await start()
      await ctx.api.chatSend(SESSION, 'run something long in the background')
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.backgroundTasks?.length ?? 0, { timeout: 20_000 }).toBe(1)
      const taskId = (await ctx.api.chatState(SESSION))?.backgroundTasks?.[0]?.taskId ?? ''
      await ctx.api.chatStopTask(SESSION, taskId)
      await expect.poll(async () => (await ctx.api.chatState(SESSION))?.backgroundTasks?.length ?? 0, { timeout: 20_000 }).toBe(0)
      await expect(ctx.api.chatStopTask(SESSION, taskId)).rejects.toThrow(/No task found/)
      await expect(ctx.api.chatStopTask(SESSION, 'not a task id!')).rejects.toThrow()
    })

    it('Send now for a message that is not queued changes nothing', async () => {
      await start()
      await ctx.api.chatSendNow(SESSION, 'no-such-message')
      expect(await ctx.api.chatState(SESSION)).toMatchObject({ status: 'idle', queued: [] })
    })

    it('refuses to drive a session that is not chatting', async () => {
      await expect(ctx.api.chatSend(SESSION, 'hello')).rejects.toThrow()
      await expect(ctx.api.chatInterrupt(SESSION)).rejects.toThrow()
      await expect(ctx.api.chatSendNow(SESSION, 'q1')).rejects.toThrow()
      await expect(ctx.api.chatRespond(SESSION, 'r', { behavior: 'deny' })).rejects.toThrow()
      await expect(ctx.api.chatElicitationAnswer(SESSION, 'r', { action: 'decline' })).rejects.toThrow()
      await expect(ctx.api.chatSetPermissionMode(SESSION, 'plan')).rejects.toThrow()
      await expect(ctx.api.chatSetModel(SESSION, 'haiku')).rejects.toThrow()
      await expect(ctx.api.chatSetEffort(SESSION, 'low')).rejects.toThrow()
      await expect(ctx.api.chatStopTask(SESSION, 'b1')).rejects.toThrow()
      await expect(ctx.api.chatMcp(SESSION, { kind: 'status' })).rejects.toThrow()
    })

    it('refuses a mode or decision it does not know, and a session the app does not know', async () => {
      await start()
      await expect(ctx.api.chatSetPermissionMode(SESSION, 'yolo' as never)).rejects.toThrow()
      await expect(ctx.api.chatRespond(SESSION, 'r', { behavior: 'maybe' } as never)).rejects.toThrow()
      await expect(ctx.api.chatRespond(SESSION, 'r', { behavior: 'allow', answers: { q: 5 } } as never)).rejects.toThrow()
      await expect(ctx.api.chatElicitationAnswer(SESSION, 'r', { action: 'accept', content: { runner: 5 } } as never)).rejects.toThrow()
      await expect(ctx.api.chatStart(asSessionId('99999999-9999-9999-9999-999999999999'), { takeOver: false })).rejects.toThrow()
    })

    it('takes a model id only of the shape Claude\'s have, and an effort only of its own, running or not', async () => {
      await expect(ctx.api.chatStart(SESSION, { takeOver: false, model: 'vendor/model' })).rejects.toThrow('Claude does not have the model “vendor/model”.')
      await expect(ctx.api.chatStart(SESSION, { takeOver: false, effort: 'ultra' })).rejects.toThrow('Claude does not have the effort “ultra”.')
      expect(await ctx.api.chatState(SESSION)).toBeNull()
      await start()
      for (const model of ['vendor/model', 'not a model!', 'opus;reboot', '$(reboot)']) {
        await expect(ctx.api.chatSetModel(SESSION, model)).rejects.toThrow('Claude does not have the model')
      }
      await expect(ctx.api.chatSetEffort(SESSION, 'ultra')).rejects.toThrow('Claude does not have the effort “ultra”.')
    })

    it('refuses an id no agent could have, before it is looked at', async () => {
      await start()
      for (const id of ['', '--model', 'a\nb', 'x'.repeat(201)]) {
        await expect(ctx.api.chatSetModel(SESSION, id)).rejects.toThrow()
        await expect(ctx.api.chatSetEffort(SESSION, id)).rejects.toThrow()
        await expect(ctx.api.chatStart(OTHER, { takeOver: false, model: id })).rejects.toThrow()
        await expect(ctx.api.chatStart(OTHER, { takeOver: false, effort: id })).rejects.toThrow()
      }
      expect(await ctx.api.chatState(OTHER)).toBeNull()
    })

    it('stopping ends the chat: a window that showed it keeps the ended state, one that did not finds nothing', async () => {
      ctx.api.chatAttach(SESSION)
      await start()
      await start(OTHER)
      await ctx.api.chatStop(SESSION)
      await ctx.api.chatStop(OTHER)
      expect(await ctx.api.chatState(SESSION)).toMatchObject({ status: 'exited', error: null })
      expect(await ctx.api.chatState(OTHER)).toBeNull()
      // Once the window lets go of it, it is forgotten too.
      ctx.api.chatDetach(SESSION)
      expect(await ctx.api.chatState(SESSION)).toBeNull()
      // And it can be started again.
      expect(await start()).toMatchObject({ status: 'idle' })
    })

    it('a session without a terminal of its own is not busy', async () => {
      expect(await ctx.api.terminalBusy(SESSION)).toEqual({ busy: false, backgroundTasks: 0 })
    })
  })
}
