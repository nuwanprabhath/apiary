import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { asSessionId } from '@shared/domain/ids'
import { AUTO_CONTINUE_AFTER_RESET_MS } from '@shared/autoContinue'
import { capabilitiesOf } from '@shared/providers'
import { CLAUDE_ANSWERS_MS } from '../fixtures/fakeClaude'
import { ChatManager } from '../../src/main/chat/chatManager'
import { AutoContinue } from '../../src/main/schedule/autoContinue'
import { sessionFileTail } from '../../src/main/schedule/limitReset'
import { NO_OS_SCHEDULER } from '../../src/main/schedule/osScheduler'
import { ScheduleService } from '../../src/main/schedule/scheduleService'
import type { ScheduleFile } from '../../src/main/schedule/scheduleStore'
import { stubAccounts } from '../fixtures/launchAccounts'
import { claudeChatOf } from '../fixtures/claudeChatOf'

/**
 * The real chat (a login shell running tests/fixtures/fake-claude-chat.mjs) stops at a usage limit
 * with `/limit`; auto continue reads the session file claude wrote, keeps one schedule at the reset
 * plus two minutes, and that schedule, fired, sends "continue" into the chat.
 */
const FAKE = resolve(__dirname, '../fixtures/fake-claude-chat.mjs')
const SESSION = asSessionId('11111111-2222-3333-4444-666666666666')

let manager: ChatManager | null = null
let dir: string | null = null
afterEach(async () => {
  await manager?.stopAll()
  if (dir !== null) rmSync(dir, { recursive: true, force: true })
  manager = null
  dir = null
})

const received = (log: string): { text: string; mode: string }[] =>
  (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { text: string; mode: string }) : [])

function sessionFile(root: string): string | null {
  const projects = join(root, 'projects')
  if (!existsSync(projects)) return null
  for (const folder of readdirSync(projects)) {
    const file = join(projects, folder, `${SESSION}.jsonl`)
    if (existsSync(file) && readFileSync(file, 'utf8').includes('hit your limit')) return file
  }
  return null
}

describe('auto continue over a real chat', () => {
  it('a limit hit schedules "continue" at the reset plus two minutes, and firing it sends "continue" to the chat', async () => {
    const work = mkdtempSync(join(tmpdir(), 'apiary-autocontinue-'))
    dir = work
    const root = join(work, 'config')
    const log = join(work, 'received.jsonl')
    const accounts = { ...stubAccounts(), launchEnv: () => ({ CLAUDE_CONFIG_DIR: root, APIARY_FAKE_CLAUDE_LOG: log }) }
    manager = new ChatManager({
      chatOf: claudeChatOf({ claudeBin: () => FAKE, accounts }),
      accounts,
      onChange: () => undefined,
    })
    manager.start(SESSION, work)
    manager.send(SESSION, '/limit 1')
    await expect.poll(() => sessionFile(root), { timeout: CLAUDE_ANSWERS_MS }).not.toBeNull()
    const file = sessionFile(root) ?? ''

    let saved: ScheduleFile = { messages: [], notices: [] }
    const schedules = new ScheduleService({
      store: { load: () => saved, save: (f) => { saved = structuredClone(f) } },
      os: NO_OS_SCHEDULER,
      jobs: { write: () => undefined, remove: () => undefined, result: () => null, runningSince: () => null, logTail: () => '' },
      session: () => ({ cwd: work, account: 'main' }),
      launch: () => ({ claudeBin: FAKE, shell: '/bin/sh', env: {} }),
      deliver: async (sessionId, text) => { manager?.send(sessionId, text) },
      capabilities: capabilitiesOf,
      limitResetsAt: () => null,
      onChanged: () => undefined,
    })
    await schedules.start()
    const auto = new AutoContinue({ enabled: () => true, schedules, readTail: sessionFileTail })
    await auto.transcriptChanged(SESSION, file)
    await auto.transcriptChanged(SESSION, file)

    const waiting = schedules.state().messages
    expect(waiting).toHaveLength(1)
    const [message] = waiting
    expect(message).toMatchObject({ sessionId: SESSION, text: 'continue', auto: true })
    // The fake's reset is the next whole minute at least a minute ahead.
    const at = message?.at ?? 0
    expect(at - AUTO_CONTINUE_AFTER_RESET_MS).toBeGreaterThan(Date.now())
    expect(at - AUTO_CONTINUE_AFTER_RESET_MS).toBeLessThanOrEqual(Date.now() + 2 * 60_000)

    await schedules.sendNow(message?.id ?? '')
    await expect.poll(() => received(log).map((r) => `${r.mode}:${r.text}`), { timeout: CLAUDE_ANSWERS_MS }).toContain('chat:continue')
    expect(schedules.state().messages).toEqual([])
    schedules.dispose()
  })
})
