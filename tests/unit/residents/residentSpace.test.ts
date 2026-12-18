import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ResidentMessage } from '@shared/domain/residents'
import { ResidentSpace } from '../../../src/main/residents/residentSpace'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('the history file', () => {
  it('a history file without via or note reads as before, and one with them keeps them', () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const old: ResidentMessage = { id: 'a', role: 'user', text: 'hi', at: 1, streaming: false }
    const space = new ResidentSpace(root, 'regent')
    space.saveHistory([old])
    expect(space.loadHistory()).toEqual([old])

    const messages: ResidentMessage[] = [
      { id: 'b', role: 'user', text: 'from slack', at: 2, streaming: false, via: 'slack' },
      { id: 'c', role: 'user', text: 'A session finished', at: 3, streaming: false, note: true },
    ]
    space.saveHistory(messages)
    expect(new ResidentSpace(root, 'regent').loadHistory()).toEqual(messages)
  })

  it('a message with an unknown via is dropped', () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const space = new ResidentSpace(root, 'regent')
    space.saveHistory([{ id: 'x', role: 'user', text: 't', at: 1, streaming: false, via: 'sms' as never }])
    expect(new ResidentSpace(root, 'regent').loadHistory()).toEqual([])
  })
})

describe('the attention', () => {
  it('keeps the message an update is about across a restart; older state without it still reads', () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const space = new ResidentSpace(root, 'regent')
    space.setAttention({ count: 1, summary: 'New update', messageId: 'assistant-7' })
    expect(new ResidentSpace(root, 'regent').attention()).toEqual({ count: 1, summary: 'New update', messageId: 'assistant-7' })
    space.setAttention({ count: 2, summary: 'Two MRs wait' })
    expect(new ResidentSpace(root, 'regent').attention()).toEqual({ count: 2, summary: 'Two MRs wait' })
  })

  it('a message id that is no string is not trusted', async () => {
    const { writeFileSync } = await import('node:fs')
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const space = new ResidentSpace(root, 'regent')
    space.setAttention(null)
    writeFileSync(join(space.dir, 'state.json'), JSON.stringify({ version: 1, claudeSessionId: null, attention: { count: 1, summary: 'New update', messageId: 42 } }))
    expect(new ResidentSpace(root, 'regent').attention()).toEqual({ count: 1, summary: 'New update' })
  })
})

describe('clearing notes and state ("Delete my data")', () => {
  it('empties the MR desk\'s state and the program folders the kind names, keeps the rest, and never leaves the space', async () => {
    const { existsSync, mkdirSync, writeFileSync } = await import('node:fs')
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const space = new ResidentSpace(root, 'scout')
    for (const d of ['mra/state', 'tka/state', 'bin']) mkdirSync(join(space.dir, d), { recursive: true })
    writeFileSync(join(space.dir, 'tka', 'state', 'tka.db'), 'x')
    writeFileSync(join(space.dir, 'tka', 'config.json'), '{}')
    const outside = join(root, 'outside')
    mkdirSync(outside)
    await space.clearNotesAndState([join(space.dir, 'tka', 'state'), outside, space.dir])
    expect(existsSync(join(space.dir, 'tka', 'state'))).toBe(false)
    expect(existsSync(join(space.dir, 'mra', 'state'))).toBe(false)
    expect(existsSync(join(space.dir, 'tka', 'config.json'))).toBe(true)
    expect(existsSync(join(space.dir, 'bin'))).toBe(true)
    expect(existsSync(outside)).toBe(true)
  })
})

describe('the MCP config', () => {
  it('asks Claude Code to load Apiary\'s tools up front, so no call is made against a schema it has not seen', () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-space-'))
    dirs.push(root)
    const file = new ResidentSpace(root, 'regent').writeMcpConfig('http://127.0.0.1:1/mcp', 'token')
    const config = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers: Record<string, { alwaysLoad?: unknown }> }
    expect(config.mcpServers.apiary?.alwaysLoad).toBe(true)
  })
})
