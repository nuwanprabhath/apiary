/** Claude's chat part, and the manager's side of a provider that picks its own session ids. */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { emptyChatState, type ChatDecision, type ChatPermissionRequest, type PermissionOption } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { ChatManager } from '../../../src/main/chat/chatManager'
import { createClaudeChat } from '../../../src/main/chat/claudeChat'
import type { AgentChatRequest } from '../../../src/main/providers/agent'
import type { ChatEngine, ProviderChat } from '../../../src/main/providers/types'
import { claudeChatOf } from '../../fixtures/claudeChatOf'
import { stubAccounts } from '../../fixtures/launchAccounts'

const MADE = asSessionId('22222222-2222-4222-8222-222222222222')
const nothing = { changed: () => {}, moved: () => {} }

/** A chat part whose `create` waits until the test answers it. */
function slow() {
  let running = true
  let stops = 0
  const engine = {
    sessionId: MADE, pid: null,
    get running() { return running },
    get current() { return emptyChatState(MADE, 'antigravity') },
    stop: async () => { running = false; stops += 1 },
  } as ChatEngine
  let answer: () => void = () => {}
  const part: ProviderChat = {
    open: () => engine,
    create: (_request, sink) => new Promise((resolve) => {
      // A program may report before it has answered with the session.
      sink.changed(engine.current)
      answer = () => { resolve(engine) }
    }),
  }
  const heard: unknown[] = []
  const manager = new ChatManager({ chatOf: () => part, accounts: stubAccounts(), onChange: (state) => { heard.push(state) } })
  return { manager, heard, answer: () => { answer() }, stops: () => stops, running: () => running }
}

describe('a provider that picks its own ids', () => {
  it('gives nobody the id until it has made the session', async () => {
    const { manager, heard, answer } = slow()
    const started = manager.create('antigravity', '/w', {}, null)
    expect([manager.has(MADE), manager.state(MADE), heard]).toEqual([false, null, []])
    answer()
    await expect(started).resolves.toMatchObject({ sessionId: MADE })
    expect(manager.has(MADE)).toBe(true)
  })

  it('leaves no process when Apiary quits before the session is made', async () => {
    const { manager, answer, stops, running } = slow()
    const refused = manager.create('antigravity', '/w', {}, null).then(() => 'started', (e: unknown) => String(e))
    const stopped = manager.stopAll()
    answer()
    await stopped
    await expect(refused).resolves.toContain('closing')
    expect([stops(), running(), manager.has(MADE)]).toEqual([1, false, false])
  })
})

describe('an answer to a card', () => {
  const ONCE: PermissionOption = { id: 'once', kind: 'allow-once', label: 'Allow once' }
  const ODD: PermissionOption = { id: 'odd', kind: 'unknown', label: 'Yes' }

  function asked(options?: PermissionOption[]) {
    const answers: ChatDecision[] = []
    const card: ChatPermissionRequest = { requestId: '1', toolName: 'Bash', description: '', input: {}, canAlwaysAllow: false, ...(options !== undefined && { options }) }
    const engine = {
      sessionId: MADE, pid: null, running: true, current: { ...emptyChatState(MADE, 'antigravity'), permissions: [card] },
      respond: (_id: string, decision: ChatDecision) => { answers.push(decision) },
    } as unknown as ChatEngine
    const manager = new ChatManager({ chatOf: () => ({ open: () => engine, create: null }), accounts: stubAccounts(), onChange: () => {} })
    manager.start(MADE, '/w', {}, null, 'antigravity')
    return { manager, answers }
  }

  it('reaches the agent as one of the choices it offered', () => {
    const { manager, answers } = asked([ONCE, ODD])
    manager.respond(MADE, '1', { behavior: 'allow', always: true })
    manager.respond(MADE, '1', { behavior: 'choose', optionId: 'odd' })
    expect(answers).toEqual([{ behavior: 'choose', optionId: 'once' }, { behavior: 'choose', optionId: 'odd' }])
  })

  it('never reaches it as a choice it did not offer, or as one Apiary only guessed at', () => {
    const { manager, answers } = asked([ODD])
    expect(() => { manager.respond(MADE, '1', { behavior: 'choose', optionId: 'once' }) }).toThrow('not offered')
    expect(() => { manager.respond(MADE, '1', { behavior: 'allow' }) }).toThrow('No single choice')
    const plain = asked()
    expect(() => { plain.manager.respond(MADE, '1', { behavior: 'choose', optionId: 'once' }) }).toThrow('not offered')
    expect([answers, plain.answers]).toEqual([[], []])
  })

  it('to a card that is no longer open is nothing', () => {
    const { manager, answers } = asked([ONCE])
    manager.respond(MADE, '2', { behavior: 'allow' })
    expect(answers).toEqual([])
  })

  it('what the agent has no part for is refused by its name', async () => {
    const { manager } = asked()
    expect(() => { manager.sendNow(MADE, 'q') }).toThrow('Antigravity cannot take a waiting message')
    await expect(manager.stopTask(MADE, 't')).rejects.toThrow('Antigravity has no background tasks')
    await expect(manager.mcp(MADE, { kind: 'list' } as never)).rejects.toThrow('Antigravity has no MCP card')
  })
})

describe('Claude\'s chat', () => {
  it('takes the id it is given, and starts only under an account', () => {
    const chat = createClaudeChat({ claudeBin: () => undefined, accounts: stubAccounts(), spawn: () => { throw new Error('must not start') } })
    expect(chat.create).toBeNull()
    const request: AgentChatRequest = { sessionId: MADE, nativeId: MADE, named: asSessionId, fresh: true, forkOf: null, cwd: '/w', account: null, policy: null, extra: null, options: {} }
    expect(() => chat.open(request, nothing)).toThrow('under an account')
  })
})

describe('"Always allow" on a card of Claude\'s', () => {
  const MODE = { type: 'setMode', mode: 'acceptEdits', destination: 'session' }
  const RULE = { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'allow', destination: 'session' }
  const POLICY = { disallowedTools: ['Edit'], env: {}, settingsFile: '/g/claude-settings.json' }

  /** What the card offers, and what claude is sent when a person says always. */
  async function answered(suggestions: object[], restricted: boolean): Promise<{ offered: boolean | undefined; sent: unknown }> {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const spawn = () => Object.assign(new EventEmitter(), { stdin, stdout, stderr: new PassThrough(), pid: 4242, kill: () => true }) as never
    const manager = new ChatManager({ chatOf: claudeChatOf({ claudeBin: () => 'claude', accounts: stubAccounts(), spawn }), accounts: stubAccounts(), onChange: () => {} })
    manager.start(MADE, '/w', restricted ? { policy: POLICY } : {})
    const request = { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'mkdir x' }, permission_suggestions: suggestions }
    stdout.write(`${JSON.stringify({ type: 'control_request', request_id: 'r1', request })}\n`)
    await expect.poll(() => manager.state(MADE)?.permissions.length).toBe(1)
    const offered = manager.state(MADE)?.permissions[0]?.canAlwaysAllow
    manager.respond(MADE, 'r1', { behavior: 'allow', always: true })
    const lines = String(stdin.read()).trim().split('\n').map((l) => JSON.parse(l) as { type: string; response?: { response: Record<string, unknown> } })
    return { offered, sent: lines.find((l) => l.type === 'control_response')?.response?.response.updatedPermissions }
  }

  it('never changes the mode of a restricted chat, and is not offered when it would do nothing else', async () => {
    expect(await answered([MODE], true)).toEqual({ offered: false, sent: undefined })
  })

  it('still adds the rule Claude suggested beside it', async () => {
    expect(await answered([MODE, RULE], true)).toEqual({ offered: true, sent: [RULE] })
  })

  it('does all Claude suggested in any other chat', async () => {
    expect(await answered([MODE], false)).toEqual({ offered: true, sent: [MODE] })
    expect(await answered([MODE, RULE], false)).toEqual({ offered: true, sent: [MODE, RULE] })
  })
})
