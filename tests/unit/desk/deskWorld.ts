import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { ChatDecision } from '@shared/domain/chat'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { ResidentPermissionRequest, ResidentRefused } from '@shared/domain/residents'
import type { DeskParts } from '../../../src/main/desk/desk'
import type { DeskMemoryKill, DeskMemorySample, DeskPreviousRun } from '../../../src/main/desk/deskPiece'
import type { ResidentRecovered } from '../../../src/main/residents/residentRecovery'
import type { SessionEvent } from '../../../src/main/driving/sessionDriver'
import { SlackBridge, type SlackInbound } from '../../../src/main/slack/slackBridge'
import type { SlackAttachment } from '../../../src/main/slack/slackFiles'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'

/** A real bridge over the fake Slack, a fake driver and a fake residents service; handlers are driven directly. */
export async function deskWorld() {
  const slack = fakeSlack()
  const store = new SlackStore(join(mkdtempSync(join(tmpdir(), 'apiary-desk-')), 'slack.json'), memoryCipher())
  const bridge = new SlackBridge({ store, api: slack })
  await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: false })
  const driverListeners = new Set<(e: SessionEvent) => void>()
  const permListeners = new Set<(id: string, r: ResidentPermissionRequest[]) => void>()
  const answers: { sessionId: string; requestId: string; decision: ChatDecision }[] = []
  /** What answering a request does instead of taking the answer, by request id. */
  const failing = new Map<string, () => unknown>()
  const residentAnswers: { id: string; requestId: string; allow: boolean }[] = []
  const interrupted: string[] = []
  const stopped: string[] = []
  const states = new Map<string, { title: string; status: string; since: number | null }>()
  const driver = {
    onEvent: (l: (e: SessionEvent) => void) => { driverListeners.add(l); return () => { driverListeners.delete(l) } },
    answer: (sessionId: string, requestId: string, decision: ChatDecision) => {
      const fail = failing.get(requestId)
      if (fail !== undefined) return fail()
      answers.push({ sessionId, requestId, decision })
      return 'taken'
    },
    interrupt: (id: string) => { interrupted.push(id) },
    stateOf: (id: string) => states.get(id) ?? { title: id, status: 'unknown', since: null },
  }
  const notes: { id: string; label: string; text: string; origin?: 'note' | 'slack' }[] = []
  const recoveredListeners = new Set<(e: ResidentRecovered) => void>()
  const turnListeners = new Set<(e: { residentId: string; text: string; origin: string; loginRefused?: boolean }) => void>()
  const refusalListeners = new Set<(e: ResidentRefused) => void>()
  const regent = { id: 'r1', name: 'Regent', kindId: 'regent', state: 'idle', onDuty: true, busy: false, setupNeeded: null as string | null }
  const away = { holiday: false }
  const restarted: string[] = []
  const killListeners = new Set<(k: DeskMemoryKill) => void>()
  const pressureListeners = new Set<(s: DeskMemorySample) => void>()
  const memoryState: { previous: DeskPreviousRun | null } = { previous: null }
  const memory = {
    onKilled: (l: (k: DeskMemoryKill) => void) => { killListeners.add(l); return () => { killListeners.delete(l) } },
    onPressure: (l: (s: DeskMemorySample) => void) => { pressureListeners.add(l); return () => { pressureListeners.delete(l) } },
    previousRun: () => Promise.resolve(memoryState.previous),
  }
  const residents = {
    note: (id: string, o: { label: string; text: string; origin?: 'note' | 'slack' }) => { notes.push({ id, ...o }) },
    onRecovered: (l: (e: ResidentRecovered) => void) => { recoveredListeners.add(l); return () => { recoveredListeners.delete(l) } },
    onPermissions: (l: (id: string, r: ResidentPermissionRequest[]) => void) => { permListeners.add(l); return () => { permListeners.delete(l) } },
    answerPermission: (id: string, requestId: string, allow: boolean) => {
      const fail = failing.get(requestId)
      if (fail !== undefined) return fail()
      residentAnswers.push({ id, requestId, allow })
      return true
    },
    stop: (id: string) => { stopped.push(id) },
    restart: (id: string) => { restarted.push(id); return Promise.resolve() },
    onTurnEnded: (l: (e: { residentId: string; text: string; origin: string; loginRefused?: boolean }) => void) => { turnListeners.add(l); return () => { turnListeners.delete(l) } },
    onRefusal: (l: (e: ResidentRefused) => void) => { refusalListeners.add(l); return () => { refusalListeners.delete(l) } },
    names: () => [{ ...regent }],
  }
  const proactive = { onHoliday: () => away.holiday }
  /** Sessions the helpers may not read. */
  const withheld = new Set<string>()
  const reading = { may: (id: string) => !withheld.has(id), onChange: () => () => {} }
  const parts = { bridge, driver, residents, memory, proactive, reading, escalated: () => false } as unknown as DeskParts
  const handlers: { order: number; fn: (m: SlackInbound) => boolean | Promise<boolean> }[] = []
  const realHandle = bridge.handle.bind(bridge)
  vi.spyOn(bridge, 'handle').mockImplementation((order, fn) => { handlers.push({ order, fn }); return realHandle(order, fn) })
  return {
    slack, bridge, parts, withheld, regent, away, answers, failing, residentAnswers, interrupted, stopped, restarted, states, notes, memoryState,
    turnEnded: (e: { residentId: string; text: string; origin: string; loginRefused?: boolean }) => { for (const l of [...turnListeners]) l(e) },
    refused: (e: ResidentRefused) => { for (const l of [...refusalListeners]) l(e) },
    kill: (k: DeskMemoryKill) => { for (const l of [...killListeners]) l(k) },
    pressure: (s: DeskMemorySample) => { for (const l of [...pressureListeners]) l(s) },
    recovered: (e: ResidentRecovered) => { for (const l of [...recoveredListeners]) l(e) },
    sid: (s: string): SessionId => asSessionId(s),
    emit: (e: SessionEvent) => { for (const l of [...driverListeners]) l(e) },
    residentRequests: (id: string, r: ResidentPermissionRequest[]) => { for (const l of [...permListeners]) l(id, r) },
    /** The owner's message: opens the task for a top-level one, then asks the handlers in order. */
    async say(thread: string, text: string, kind: 'task' | 'reply' = 'reply', files: SlackAttachment[] = []): Promise<boolean> {
      const ts = slack.ownerSays(text, kind === 'reply' ? { thread } : {})
      if (kind === 'task') bridge.tasks.open(ts, text)
      const at = kind === 'task' ? ts : (slack.threadOf(ts) ?? thread)
      for (const h of [...handlers].sort((a, b) => a.order - b.order)) if (await h.fn({ thread: at, ts, text, kind, files })) return true
      return false
    },
  }
}
