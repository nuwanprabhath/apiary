import { existsSync, mkdtempSync, readFileSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SlackBridge, type SlackInbound } from '../../../src/main/slack/slackBridge'
import { FILES_KEPT_MS, MAX_FILE_BYTES, SlackFiles, safeFileName } from '../../../src/main/slack/slackFiles'
import { SlackStore } from '../../../src/main/slack/slackStore'
import { fakeSlack, type FakeSlack } from '../../fixtures/fakeSlack'
import { memoryCipher } from '../../fixtures/memoryCipher'

const PNG = { name: 'screenshot.png', mimetype: 'image/png', bytes: 'not really a png' }

async function bridgeWithFiles(): Promise<{ slack: FakeSlack; seen: SlackInbound[]; dir: string; stop: () => Promise<void> }> {
  const slack = fakeSlack({ now: Date.now })
  const home = mkdtempSync(join(tmpdir(), 'apiary-slackfiles-'))
  const store = new SlackStore(join(home, 'slack.json'), memoryCipher())
  const dir = join(home, 'slack-files')
  const bridge = new SlackBridge({ store, api: slack, now: Date.now, files: new SlackFiles({ dir, api: slack, now: Date.now }) })
  await bridge.configure({ token: 'xoxb-test-token', channel: 'work', ownerId: slack.owner, enabled: true })
  const seen: SlackInbound[] = []
  bridge.handle(10, (m) => { seen.push(m); return true })
  const stop = bridge.start()
  await vi.advanceTimersByTimeAsync(1)
  return { slack, seen, dir, stop }
}

describe('files on the owner\'s Slack messages', () => {
  let stop: (() => Promise<void>) | null = null
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T10:00:00Z')) })
  afterEach(async () => { await stop?.(); stop = null; vi.useRealTimers() })

  it('a screenshot on a task reaches the handler saved to disk, with its path', async () => {
    const w = await bridgeWithFiles()
    stop = w.stop
    w.slack.ownerSays('btw this is what I can see', { files: [PNG] })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(w.seen).toHaveLength(1)
    const [file] = w.seen[0]?.files ?? []
    expect(file).toMatchObject({ name: 'screenshot.png', mimetype: 'image/png', problem: null })
    expect(file?.path?.startsWith(w.dir)).toBe(true)
    expect(readFileSync(file?.path ?? '', 'utf8')).toBe('not really a png')
    expect(statSync(file?.path ?? '').mode & 0o777).toBe(0o600)
  })

  it('any kind of file in a thread reply arrives too, and a file_share message counts as the owner\'s', async () => {
    const w = await bridgeWithFiles()
    stop = w.stop
    const task = w.slack.ownerSays('the dashboard is blank')
    await vi.advanceTimersByTimeAsync(10_000)
    w.slack.ownerSays('', { thread: task, subtype: 'file_share', files: [{ name: 'console.log', mimetype: 'text/plain', bytes: 'TypeError: x is undefined' }] })
    await vi.advanceTimersByTimeAsync(10_000)
    const reply = w.seen.find((m) => m.kind === 'reply')
    expect(reply?.files.map((f) => f.name)).toEqual(['console.log'])
    expect(readFileSync(reply?.files[0]?.path ?? '', 'utf8')).toBe('TypeError: x is undefined')
  })

  it('a file Slack will not hand over is listed with why: no files:read scope, or no download link', async () => {
    const w = await bridgeWithFiles()
    stop = w.stop
    w.slack.failNext('download', 'missing_scope')
    w.slack.ownerSays('two files', { files: [PNG, { name: 'doc.gdoc', mimetype: 'application/vnd.google-apps.document', bytes: '', url: null }] })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(w.seen[0]?.files.map((f) => [f.name, f.path, f.problem])).toEqual([
      ['screenshot.png', null, 'The Slack app is missing a permission (scope).'],
      ['doc.gdoc', null, 'Slack offers no download for it (a file from another service, or hidden).'],
    ])
    expect(w.seen[0]?.text).toBe('two files')
  })
})

describe('SlackFiles', () => {
  const files = (): { store: SlackFiles; slack: FakeSlack; dir: string; now: { ms: number } } => {
    const slack = fakeSlack()
    const dir = join(mkdtempSync(join(tmpdir(), 'apiary-slackfiles-')), 'slack-files')
    const now = { ms: Date.parse('2026-12-10T10:00:00Z') }
    return { store: new SlackFiles({ dir, api: slack, now: () => now.ms }), slack, dir, now }
  }

  it('refuses a file larger than it takes without downloading it', async () => {
    const f = files()
    const [big] = await f.store.fetch('1.0', '1.0', [{ id: 'F1', name: 'film.mov', mimetype: 'video/quicktime', size: MAX_FILE_BYTES + 1, url: 'https://files.slack.com/x' }])
    expect(big?.path).toBeNull()
    expect(big?.problem).toMatch(/takes files up to 50 MB/)
    expect(f.slack.calls().download ?? 0).toBe(0)
  })

  it('removes a thread\'s files once untouched for a week, and clear removes them all', async () => {
    const f = files()
    f.slack.ownerSays('x', { files: [PNG] })
    const [msg] = await f.slack.history(f.slack.channel.id, 1)
    const [saved] = await f.store.fetch('1.0', '1.0', msg?.files ?? [])
    const folder = join(f.dir, '1.0')
    expect(f.store.prune()).toBe(0)
    const old = (f.now.ms - FILES_KEPT_MS - 1000) / 1000
    utimesSync(folder, old, old)
    expect(f.store.prune()).toBe(1)
    expect(existsSync(saved?.path ?? '')).toBe(false)
    await f.store.fetch('2.0', '2.0', msg?.files ?? [])
    f.store.clear()
    expect(existsSync(f.dir)).toBe(false)
  })

  it('keeps a file name to one safe path segment', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('a\\b\\..\\evil.sh')).toBe('evil.sh')
    expect(safeFileName('my report (final).pdf')).toBe('my report _final_.pdf')
    expect(safeFileName('..')).toBe('file')
    expect(safeFileName('.hidden')).toBe('hidden')
  })
})
