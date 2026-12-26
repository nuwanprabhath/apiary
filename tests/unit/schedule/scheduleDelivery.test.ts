import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { capabilitiesOf } from '@shared/providers'
import { createSchedules } from '../../../src/main/app/scheduleContainer'
import { PromptRefusedError } from '../../../src/main/terminals/openQuestion'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const SESSION = asSessionId('11111111-1111-4111-8111-111111111111')
let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'apiary-delivery-')) })
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

/** Schedules over one session open in a terminal, whose `sendPrompt` fails with `error`. */
async function sendInto(error: Error) {
  const sendPrompt = vi.fn(() => Promise.reject(error))
  const { service } = createSchedules({
    paths: { userData: home, scheduledMessagesFile: join(home, 'scheduled.json'), configRoot: home }, os: null, model: undefined, isRestricted: () => false,
    store: { getSession: () => ({ cwd: home }), providers: { providerOf: () => 'antigravity' } } as never,
    accounts: { accountOf: () => 'main' } as never,
    chat: { requireEnabled: () => {}, state: () => null, terminalsOf: () => ['p1'] } as never,
    service: { sendPrompt, providers: { capabilities: capabilitiesOf } } as never,
  })
  const message = await service.set({ id: null, sessionId: SESSION, text: 'go on', at: Date.now() + 3_600_000 })
  const failure = await service.sendNow(message.id).then(() => null, (e: unknown) => e)
  service.dispose()
  return { state: service.state(), failure, message }
}

it('a message refused before anything was typed stays scheduled', async () => {
  const { state, failure, message } = await sendInto(new PromptRefusedError('Antigravity is waiting', false))
  expect(state).toMatchObject({ messages: [message], notices: [] })
  expect(failure).toMatchObject({ message: 'Antigravity is waiting' })
})

it('one refused after its text was typed becomes a notice, since another try could send it twice', async () => {
  const { state } = await sendInto(new PromptRefusedError('Its text may still be there', true))
  expect(state).toMatchObject({ messages: [], notices: [{ ok: false, text: 'go on', detail: 'Its text may still be there' }] })
})
