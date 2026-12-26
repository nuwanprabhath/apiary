import { describe, expect, it } from 'vitest'
import type { AgentTerminalRequest } from '../../../../src/main/providers/agent'
import { createCodexLaunch } from '../../../../src/main/providers/codex/launch'

const ID = '0199f0a2-7c1d-7e3f-8a4b-5c6d7e8f9a0b'
const SAID_NOTHING = '0199f0a2-7c1d-7e3f-8a4b-000000000000'

const launch = (over: { binary?: string | null; searchPath?: boolean } = {}) => createCodexLaunch({
  binary: () => over.binary ?? null, searchPath: over.searchPath ?? true, isUnsaid: (id) => id === SAID_NOTHING,
})
const terminal = (over: Partial<AgentTerminalRequest>, deps = {}) =>
  launch(deps).terminal({ intent: { kind: 'new' }, cwd: '/w', account: null, policy: null, extra: null, ...over })

const ASKS_THE_PERSON = ['-c', 'approvals_reviewer="user"']

describe('a Codex terminal', () => {
  it('starts in the folder it is opened in, without the shared server, and asks the person before anything is changed', () => {
    expect(terminal({})).toEqual({ command: { bin: 'codex', flags: ['--no-daemon', '-s', 'read-only', '-a', 'on-request', ...ASKS_THE_PERSON] }, env: {} })
    expect(terminal({}, { binary: '/opt/codex', searchPath: false })).toMatchObject({ command: { bin: '/opt/codex' } })
  })

  it('goes on in a conversation by its id, held to the same', () => {
    expect(terminal({ intent: { kind: 'resume', nativeId: ID } })).toMatchObject({
      command: { flags: ['resume', ID, '--no-daemon', '-s', 'read-only', '-a', 'on-request', ...ASKS_THE_PERSON] },
    })
  })

  it.each([
    ['manual', ['-s', 'read-only', '-a', 'on-request', ...ASKS_THE_PERSON]],
    ['acceptEdits', ['-s', 'workspace-write', '-a', 'on-request', ...ASKS_THE_PERSON]],
    ['auto', ['-s', 'workspace-write', '-a', 'on-request', '-c', 'approvals_reviewer="auto_review"']],
  ] as const)('is told the mode %s, and always who reviews', (permissionMode, flags) => {
    expect(terminal({ options: { permissionMode } })).toMatchObject({ command: { flags: ['--no-daemon', ...flags] } })
  })

  it('is told a model and an effort', () => {
    expect(launch().takes).toEqual(['permissionMode', 'model', 'effort'])
    expect(terminal({ options: { model: 'gpt-6.1-sol', effort: 'high' } })).toMatchObject({
      command: { flags: expect.arrayContaining(['-m', 'gpt-6.1-sol', 'model_reasoning_effort="high"']) as string[] },
    })
  })

  it('refuses what it cannot do, in words', () => {
    expect(() => terminal({ options: { permissionMode: 'plan' } })).toThrow('Codex has no such permission mode')
    expect(() => terminal({ intent: { kind: 'fork', nativeId: ID } })).toThrow('cannot fork')
    expect(() => terminal({ intent: { kind: 'resume', nativeId: SAID_NOTHING } })).toThrow('Nothing has been said in this conversation')
    expect(() => terminal({}, { searchPath: false })).toThrow('Codex')
  })

  it('is on the conversation it was opened on, and says nothing of a new one', () => {
    const on = (openedOn: string | null) => launch().sessionOf({ pid: 1, account: null, openedOn })
    expect(on(ID)).toEqual({ nativeId: ID, name: null, nameIsUser: false, status: null })
    expect(on(null)).toBeNull()
  })
})
