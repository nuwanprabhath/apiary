/** Moving a conversation between Claude and Antigravity through the real switch service. */
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderId, SessionId } from '@shared/domain/ids'
import { MISSING_TERMINAL_TEXT } from '../../../src/main/sessions/handover'
import { createWorld, ipc, keeps, RECORDED_ID, rowOf, say, sid, textOf, waitStatus, type World } from './world'

let world: World

beforeEach(() => { world = createWorld() })
afterEach(async () => { await world.dispose() })

const row = (id: SessionId) => rowOf(world, id)
const said = async (id: SessionId): Promise<string> => textOf((await ipc(world).transcript(id)).messages)

/** A new Claude chat with one turn in it. */
async function claudeChat(): Promise<SessionId> {
  const started = await world.c.service.newSessionInFolder(world.work, { provider: 'claude', surface: 'chat' })
  const id = started.sessionId
  if (id === null) throw new Error('No session')
  await waitStatus(world, id, 'idle')
  await say(world, id, 'Fix the login redirect')
  await world.c.service.refresh()
  return id
}

/** What the popup does: asks for the draft, then confirms it, unchanged, for `to`. */
async function switchTo(from: SessionId, to: ProviderId) {
  const draft = await world.c.service.providerSwitch.handover(from)
  const result = await world.c.service.providerSwitch.switchProvider(from, { provider: to, agreedRecipient: to, handover: draft.text, stopOld: true })
  const next = result.session.sessionId
  if (next === null) throw new Error('No session')
  return { draft, result, next }
}

describe('switching a chat\'s provider', () => {
  it('makes three linked sessions from Claude to Antigravity and back', async () => {
    const first = await claudeChat()
    const before = readFileSync(row(first)?.filePath ?? '', 'utf8')

    const toAgy = await switchTo(first, 'antigravity')
    expect(toAgy.draft.text).toContain('Fix the login redirect')
    expect(toAgy.result).toMatchObject({ unsentNote: null, error: null })
    await waitStatus(world, toAgy.next, 'idle')
    await expect.poll(() => said(toAgy.next), { timeout: 15_000 }).toContain('This work was started with Claude')
    await world.c.service.refresh()

    const back = await switchTo(toAgy.next, 'claude')
    expect(back.draft.from).toBe(toAgy.next)
    expect(back.draft.text).toContain('This work was started with Antigravity')
    // The first agent's words are still there after two switches.
    expect(back.draft.text).toContain('User: This work was started with Claude')
    expect(back.result).toMatchObject({ unsentNote: null, error: null })
    await waitStatus(world, back.next, 'idle')
    await expect.poll(() => said(back.next), { timeout: 15_000 }).toContain('This work was started with Antigravity')
    await world.c.service.refresh()

    expect(new Set([first, toAgy.next, back.next]).size).toBe(3)
    expect([first, toAgy.next, back.next].map((id) => [row(id)?.provider, row(id)?.continuedFrom])).toEqual([
      ['claude', null], ['antigravity', first], ['claude', toAgy.next],
    ])
    expect([toAgy.next, back.next].map((id) => row(id)?.title)).toEqual([
      expect.stringMatching(/^CC to AG switch: /), expect.stringMatching(/^AG to CC switch: (?!CC to AG)/),
    ])
    // The old session is never changed.
    expect(readFileSync(row(first)?.filePath ?? '', 'utf8')).toBe(before)
  })

  it('drafts from the text of a conversation that was listed and never opened', async () => {
    const id = sid(RECORDED_ID)
    const listed = [{ sessionId: RECORDED_ID, cwd: world.work, title: 'Named by agy', updatedAt: '2026-12-01T00:00:00Z' }]
    world.record('kept', keeps([{ you: 'Why does the kingfisher test fail?', agy: 'The heron mock is stale.' }], listed))
    vi.stubEnv('FAKE_AGY_SAMPLE', 'kept')
    await ipc(world).discovered()

    const draft = await world.c.service.providerSwitch.handover(id)
    expect(draft.text).toContain('Why does the kingfisher test fail?')
    expect(draft.text).toContain('The heron mock is stale.')
    expect(draft.text).not.toContain(MISSING_TERMINAL_TEXT)
  })
})
