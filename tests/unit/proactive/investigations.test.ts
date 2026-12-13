import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeInvestigationGuard } from '../../../src/main/proactive/investigationGuard'
import { turnGuardSettings } from '../../../src/main/residents/claudeSettings'
import type { AgentToken } from '../../../src/main/proactive/agentToken'
import { compact } from '../../../src/main/proactive/compaction'
import { INVESTIGATION_DISALLOWED, Investigations, startInvestigation } from '../../../src/main/proactive/investigations'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'

const token = { env: () => Promise.resolve({ GITLAB_TOKEN: 'glpat-fake' }) } satisfies Pick<AgentToken, 'env'>
const GUARD = '/guard/claude-settings.json'
const deps = { guardSettingsFile: () => GUARD }
function files() {
  const dir = mkdtempSync(join(tmpdir(), 'investigations-'))
  return { main: join(dir, 'p.json'), actions: join(dir, 'a.json') }
}
afterEach(() => { vi.useRealTimers() })

describe('Investigations', () => {
  it('a marked session launches restricted with the token env and the guard, an unmarked one does not', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    inv.mark('s1', 'o1')
    expect(await inv.launchPolicy('s1')).toEqual({ disallowedTools: INVESTIGATION_DISALLOWED, env: { GITLAB_TOKEN: 'glpat-fake' }, settingsFile: GUARD })
    expect(await inv.launchPolicy('s2')).toBeNull()
  })
  it('denies the file tools as well as the shell prefixes', () => {
    for (const tool of ['Edit', 'Write', 'NotebookEdit', 'Bash(git push:*)']) expect(INVESTIGATION_DISALLOWED).toContain(tool)
  })
  it('refuses to launch when the guard cannot be written', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, { guardSettingsFile: () => { throw new Error('disk full') } })
    inv.mark('s1', 'o1')
    await expect(inv.launchPolicy('s1')).rejects.toThrow('disk full')
  })
  it('the mark survives a new instance over the same file', async () => {
    vi.useFakeTimers()
    const f = files()
    const first = new ProactiveStore(f)
    new Investigations(first, token, deps).mark('s1', 'o1')
    first.flush()
    const again = new Investigations(new ProactiveStore(f), token, deps)
    expect(await again.launchPolicy('s1')).not.toBeNull()
  })
  it('a mark is on disk the moment it is made, without the debounce or a flush', async () => {
    vi.useFakeTimers()
    const f = files()
    new Investigations(new ProactiveStore(f), token, deps).mark('s1', 'o1')
    const again = new Investigations(new ProactiveStore(f), token, deps)
    expect(await again.launchPolicy('s1')).not.toBeNull()
  })
  it('a session that follows an investigation (a /clear) is restricted and holds no slot', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    const freed = vi.fn()
    inv.onSlotFree(freed)
    inv.mark('s1', 'o1')
    inv.follow('s1', 's2')
    expect(inv.isInvestigation('s2')).toBe(true)
    expect(await inv.launchPolicy('s2')).not.toBeNull()
    expect(inv.sessionEnded('s2')).toBeNull()
    expect(freed).not.toHaveBeenCalled()
    inv.follow('other', 's3')
    expect(inv.isInvestigation('s3')).toBe(false)
  })
  it('a pty on an investigation that moves to a new session id marks the new id', () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    inv.mark('s1', 'o1')
    inv.followPtys({ s1: { sessionId: 's1' }, p9: { sessionId: 's9' } })
    expect(inv.isInvestigation('s9')).toBe(false)
    inv.followPtys({ s1: { sessionId: 's2' } })
    expect(inv.isInvestigation('s2')).toBe(true)
  })
  it('a fork of an investigation is marked once its pty learns its session id; a fork of another is not', () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    inv.mark('s1', 'o1')
    inv.noteFork('new:a', 's1')
    inv.noteFork('new:b', 'plain')
    inv.followPtys({ 'new:a': { sessionId: 'fa' }, 'new:b': { sessionId: 'fb' } })
    expect(inv.isInvestigation('fa')).toBe(true)
    expect(inv.isInvestigation('fb')).toBe(false)
  })
  it('an ended session frees its slot once and stays restricted', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    const freed: string[] = []
    inv.onSlotFree((offerId) => { freed.push(offerId) })
    inv.mark('s1', 'o1')
    expect(inv.sessionEnded('s1')).toBe('o1')
    expect(inv.sessionEnded('s1')).toBeNull()
    expect(inv.sessionEnded('nobody')).toBeNull()
    expect(freed).toEqual(['o1'])
    expect(await inv.launchPolicy('s1')).not.toBeNull()
  })
  it('prune frees the slot of a session that is gone and forgets its mark, keeping the others', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    const freed: string[] = []
    inv.onSlotFree((offerId) => { freed.push(offerId) })
    inv.mark('gone', 'o1')
    inv.mark('here', 'o2')
    inv.prune((id) => id === 'here')
    expect(freed).toEqual(['o1'])
    expect(await inv.launchPolicy('gone')).toBeNull()
    expect(await inv.launchPolicy('here')).not.toBeNull()
  })
  it('compaction never drops a mark: an old ended investigation is still restricted', async () => {
    vi.useFakeTimers()
    const DAY = 86_400_000
    vi.setSystemTime(100 * DAY)
    const store = new ProactiveStore(files())
    const inv = new Investigations(store, token, { ...deps, now: () => 10 * DAY })
    inv.mark('old', 'o1')
    inv.sessionEnded('old')
    compact(store.read(), store.readActions(), 100 * DAY, 30)
    expect(await inv.launchPolicy('old')).not.toBeNull()
  })
  it('startInvestigation marks the session as soon as it has an id', async () => {
    vi.useFakeTimers()
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    const driver = {
      folders: () => [{ id: 'f', name: 'scratch', isRepo: false }],
      startSession: vi.fn((_f: string, _t: string, _w: unknown, o?: { onSessionId?: (id: string) => void }) => {
        o?.onSessionId?.('s9')
        return Promise.resolve({ sessionId: 's9', folder: { name: 'scratch' } })
      }),
    }
    const started = await startInvestigation(driver, inv, { folderId: 'f', message: 'look' }, { id: 'o7' })
    expect(started.sessionId).toBe('s9')
    expect(inv.sessionEnded('s9')).toBe('o7')
    // Not a repository: it runs in the folder itself, and the report says so.
    expect(driver.startSession.mock.calls[0]?.[2]).toBeUndefined()
    expect(started.text).toMatch(/scratch is not a git repository, so it runs in the folder itself/)
  })
  it('startInvestigation starts in a new worktree when the folder is a git repository', async () => {
    const inv = new Investigations(new ProactiveStore(files()), token, deps)
    const driver = {
      folders: () => [{ id: 'f', name: 'repo', isRepo: true }],
      startSession: vi.fn((_f: string, _t: string, _w: unknown) => Promise.resolve({ sessionId: 's1', folder: { name: 'repo-investigate-o7abc123' } })),
    }
    const started = await startInvestigation(driver, inv, { folderId: 'f', message: 'look' }, { id: 'o7abc123-ffff' })
    expect(driver.startSession.mock.calls[0]?.[2]).toEqual({ name: 'repo-investigate-o7abc123', branch: { kind: 'new', branch: 'regent/investigate-o7abc123' } })
    expect(started.text).toMatch(/in a new worktree, repo-investigate-o7abc123/)
    // A worktree the action already names is kept.
    const named = { name: 'mine', branch: { kind: 'new' as const, branch: 'b' } }
    await startInvestigation(driver, inv, { folderId: 'f', message: 'look', worktree: named }, { id: 'o8' })
    expect(driver.startSession.mock.calls[1]?.[2]).toEqual(named)
  })
})

describe('writeInvestigationGuard', () => {
  it('writes the guard settings and a user turn origin, and returns the settings path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'))
    const hook = join(dir, 'turn-guard.mjs')
    writeFileSync(hook, '')
    const file = writeInvestigationGuard(join(dir, 'g'), hook, turnGuardSettings)
    expect(JSON.parse(readFileSync(join(dir, 'g', 'turn.json'), 'utf8'))).toEqual({ origin: 'investigation' })
    const settings = readFileSync(file, 'utf8')
    expect(settings).toContain('PreToolUse')
    expect(settings).toContain(hook)
    expect(settings).toContain('turn.json')
  })
  it('the written origin makes the real hook deny a push in any spelling and leave a read to the permission flow', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'))
    const hook = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')
    writeInvestigationGuard(join(dir, 'g'), hook, turnGuardSettings)
    const ask = (command: string): string =>
      spawnSync(process.execPath, [hook, join(dir, 'g', 'turn.json')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }), encoding: 'utf8' }).stdout
    expect(ask('git -C . push origin main')).toContain('"permissionDecision":"deny"')
    expect(ask('glab api projects/1/pipelines -X POST')).toContain('"permissionDecision":"deny"')
    expect(ask('git status')).toBe('')
  })
  it('fails closed when the hook script is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-'))
    mkdirSync(join(dir, 'r'))
    expect(() => writeInvestigationGuard(join(dir, 'g'), join(dir, 'r', 'nope.mjs'), turnGuardSettings)).toThrow('missing')
  })
})
