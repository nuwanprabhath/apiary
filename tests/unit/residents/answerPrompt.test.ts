import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { REGENT_KIND } from '@shared/domain/residents'
import { renderScreen } from '../../../src/main/pty/screen'
import { SessionDriver } from '../../../src/main/driving/sessionDriver'
import type { DeskControls } from '../../../src/main/residents/mcp/deskControl'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import { toolsFor } from '../../../src/main/residents/mcp/tools'

const SID = asSessionId('11111111-1111-4111-8111-111111111111')
const fixture = (name: string): Promise<string> => renderScreen(readFileSync(join(__dirname, '..', '..', 'fixtures', 'activity', `${name}.txt`), 'utf8'))
let prompt = ''
let idle = ''
beforeAll(async () => { prompt = await fixture('permission-prompt'); idle = await fixture('startup-idle') })

function world(gateOk: boolean) {
  let screen = ''
  const typeKey = vi.fn((_id: string, _keys: string) => {})
  const typeText = vi.fn(async () => {})
  const driver = new SessionDriver({
    chat: {
      state: () => null, start: vi.fn(), startNew: vi.fn(), startIn: vi.fn(), startFork: vi.fn(), send: vi.fn(), interrupt: vi.fn(), respond: vi.fn(),
      terminalBusy: vi.fn(async () => ({ busy: false, backgroundTasks: 0 })), onState: () => () => {},
    },
    typeIntoTerminal: typeText, typeKey, terminalScreen: () => screen,
    session: () => ({ title: 'Ticket work' }), folders: () => [], createWorktree: vi.fn(), describeFolder: vi.fn(),
    openSession: vi.fn(), refresh: vi.fn(async () => {}), now: () => 1, sleep: async () => {},
  })
  const drive = { answerPrompt: (id: typeof SID, a: Parameters<SessionDriver['answerPrompt']>[1]) => driver.answerPrompt(id, a) }
  const desk = { drive, slack: {} } as unknown as DeskControls
  const deps = {
    knowledge: null, session: () => ({ title: 'Ticket work' }), openSession: () => {}, openTabs: () => [], focusedWindow: () => null,
    residents: { kindOf: () => REGENT_KIND, currentOrigin: () => 'proactive' },
    desk: () => desk,
    proactive: () => ({ gate: () => (gateOk ? { ok: true, offerId: null } : { ok: false, why: 'Not approved.' }), guard: async () => ({ ok: true, slotId: null, release: () => {} }) }),
  } as unknown as ToolDeps
  const tool = toolsFor(['sessions.drive']).find((t) => t.name === 'answer_prompt')
  if (tool === undefined) throw new Error('no answer_prompt')
  return { typeKey, typeText, description: tool.description, show: (s: string) => { screen = s }, call: (args: unknown) => tool.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps) }
}

describe('answer_prompt', () => {
  it('is refused when no prompt is on the screen', async () => {
    const w = world(true)
    w.show(idle)
    const r = await w.call({ sessionId: SID, choice: 2 })
    expect(r.isError).toBe(true)
    expect(w.typeKey).not.toHaveBeenCalled()
  })

  it('types the chosen digit into the terminal of a session that shows a prompt', async () => {
    const w = world(true)
    w.show(prompt)
    const r = await w.call({ sessionId: SID, choice: 2 })
    expect(r.isError).toBeFalsy()
    expect(w.typeKey).toHaveBeenCalledWith(SID, '2')
    expect(r.text).toContain('Chose option 2')
  })

  it('goes through the write gate: a refused gate writes nothing', async () => {
    const w = world(false)
    w.show(prompt)
    const r = await w.call({ sessionId: SID, choice: 2 })
    expect(r).toMatchObject({ isError: true, text: 'Not approved.' })
    expect(w.typeKey).not.toHaveBeenCalled()
  })

  it('refuses text for a terminal, pointing to choice, and says so in its description', async () => {
    const w = world(true)
    w.show(prompt)
    expect(await w.call({ sessionId: SID, text: 'yes' })).toMatchObject({ isError: true, text: expect.stringContaining('Give choice') as string })
    expect(w.typeText).not.toHaveBeenCalled()
    expect(w.description).toContain('Text is refused for a terminal')
  })

  it('wants exactly one of choice and text', async () => {
    const w = world(true)
    w.show(prompt)
    expect((await w.call({ sessionId: SID, choice: 2, text: 'x' })).isError).toBe(true)
    expect((await w.call({ sessionId: SID })).isError).toBe(true)
  })
})
