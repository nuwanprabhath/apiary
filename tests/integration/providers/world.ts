/**
 * The app's real main-process graph (`createContainer`) over a temporary home, with `fake-agy` as the
 * only stand-in for `agy`. The program Apiary is told to run is a wrapper that starts `fake-agy` with
 * a preload, so each test can read what that very process received. Its recordings are a copy whose
 * folder is this test's, and a test may write one of its own.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, vi } from 'vitest'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import type { ChatState } from '@shared/domain/chat'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { createContainer, type Container } from '../../../src/main/app/container'
import { containerPaths } from '../../../src/main/app/containerPaths'
import { parseRuntimeEnv } from '../../../src/main/app/env'
import { sessionsHandlers } from '../../../src/main/ipc/handlers/sessions'
import { memoryCipher } from '../../fixtures/memoryCipher'

const FIXTURES = resolve(__dirname, '../../fixtures')
const FAKE_CLAUDE = join(FIXTURES, 'fake-claude-chat.mjs')
/** The folder the recordings were made in. */
const RECORDED_CWD = '/lab/ws'
export const RECORDED_ID = '00000000-0000-4000-8000-000000000004'

/** One `agy` process as `fake-agy` itself saw it. */
export interface Run {
  pid: number
  argv: string[]
  env: Record<string, string>
  /** The earlier ones still alive when it started. */
  beside: number[]
}

export function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

export interface World {
  c: Container
  /** The folder sessions are started in. */
  work: string
  /** Where Apiary keeps its journals. */
  journals: string
  /** Every state each chat reached, oldest first. */
  states: ChatState[]
  runs: () => Run[]
  /** Writes `acp-<name>.jsonl` beside the copied recordings, for `FAKE_AGY_SAMPLE`. */
  record: (name: string, entries: readonly Entry[]) => void
  dispose: () => Promise<void>
}

export interface Entry { dir: '>' | '<'; t: number; msg: Record<string, unknown>; exit?: number }

const dumpOf = (folder: string): string => `const { readdirSync, renameSync, writeFileSync } = require('node:fs')
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const beside = readdirSync(${JSON.stringify(folder)}).map((f) => parseInt(f, 10)).filter(alive)
const file = ${JSON.stringify(folder)} + '/' + process.pid
writeFileSync(file + '.part', JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env: process.env, beside }))
renameSync(file + '.part', file + '.json')
`

/** `fake-agy` and its recordings, moved to a folder of this test's, with `work` as their folder. */
function copyFake(dir: string, work: string): { binary: string; recordings: string; runs: string } {
  const lab = join(dir, 'agy-lab')
  const runs = join(dir, 'runs')
  mkdirSync(runs, { recursive: true })
  cpSync(join(FIXTURES, 'agy'), join(lab, 'agy'), { recursive: true })
  cpSync(join(FIXTURES, 'fake-agy.mjs'), join(lab, 'fake-agy.mjs'))
  for (const name of readdirSync(join(lab, 'agy'))) {
    const file = join(lab, 'agy', name)
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll(RECORDED_CWD, work))
  }
  const dump = join(dir, 'dump.cjs')
  writeFileSync(dump, dumpOf(runs))
  const binary = join(dir, 'agy')
  writeFileSync(binary, `#!/bin/sh\nexec "${process.execPath}" -r "${dump}" "${join(lab, 'fake-agy.mjs')}" "$@"\n`)
  chmodSync(binary, 0o755)
  return { binary, recordings: join(lab, 'agy'), runs }
}

export function createWorld(): World {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-parts-')))
  const work = join(dir, 'work')
  mkdirSync(work)
  mkdirSync(join(dir, '.claude', 'projects'), { recursive: true })
  const fake = copyFake(dir, work)
  // Where `fake-claude-chat` writes its session files.
  vi.stubEnv('APIARY_CONFIG_ROOT', join(dir, '.claude'))
  const env = parseRuntimeEnv({
    APIARY_HEADLESS: '1', APIARY_PREVIEW_PROVIDERS: '1', APIARY_NO_PATH_PROVIDERS: '1', APIARY_CONFIG_ROOT: join(dir, '.claude'),
  }, [], false)
  const paths = containerPaths(env, join(dir, 'userData'), () => join(dir, '.claude'))
  mkdirSync(paths.userData, { recursive: true })
  const c = createContainer(env, paths, {
    vsCodePath: null, zshPromptShim: join(dir, 'zsh'), linkHelper: { browser: join(dir, 'apiary-browser'), token: 'test' }, dirname: dir,
    statusBarKeychain: false, macSigned: false, isQuitting: () => false,
    homeDir: dir, host: 'test-host', appVersion: '0.0.0', resourcesDir: join(dir, 'resources'), cipher: memoryCipher(),
  })
  c.service['terminals'].setClaudeBin(FAKE_CLAUDE)
  const { providers } = c.settingsService.get()
  c.settingsService.patch({
    claudeBin: FAKE_CLAUDE,
    providers: { ...providers, antigravity: { ...providers.antigravity, enabled: true, binary: fake.binary } },
  })
  const states: ChatState[] = []
  c.chat.onState((state) => { states.push(state) })
  c.sessionWatcher.start()
  return {
    c, work, states,
    journals: join(paths.journalsDir, 'antigravity'),
    runs: () => readdirSync(fake.runs).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(fake.runs, f), 'utf8')) as Run),
    record: (name, entries) => { writeFileSync(join(fake.recordings, `acp-${name}.jsonl`), entries.map((e) => `${JSON.stringify(e)}\n`).join('')) },
    dispose: async () => {
      c.sessionWatcher.dispose()
      await c.chat.stopAll()
      await c.service.dispose()
      vi.unstubAllEnvs()
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** The handlers the windows call, over this graph. */
export function ipc(world: World) {
  const handlers = sessionsHandlers({ service: world.c.service, renameDeps: () => { throw new Error('not used') }, pickFolder: null })
  const event = {} as Parameters<typeof handlers.discovered>[0]
  return {
    discovered: () => handlers.discovered(event),
    importSessions: (ids: SessionId[]) => handlers.importSessions(event, ids, []),
    /** What opening a session asks for. */
    transcript: (id: SessionId) => handlers.transcript(event, id, undefined, true),
    /** What a tab showing the session asks for when its file was rewritten. */
    readAgain: (id: SessionId) => handlers.transcript(event, id),
  }
}

/** A new Antigravity chat, as the "+" menu starts one. */
export async function newChat(world: World): Promise<SessionId> {
  const started = await world.c.service.newSessionInFolder(world.work, { provider: 'antigravity', surface: 'chat' })
  if (started.sessionId === null) throw new Error('No session')
  return started.sessionId
}

export const latest = (world: World, id: SessionId): ChatState | undefined => [...world.states].reverse().find((s) => s.sessionId === id)

export async function waitStatus(world: World, id: SessionId, status: ChatState['status']): Promise<void> {
  await expect.poll(() => latest(world, id)?.status, { timeout: 15_000 }).toBe(status)
}

/** Sends a message and waits for its turn to end. */
export async function say(world: World, id: SessionId, text: string): Promise<void> {
  const before = latest(world, id)?.lastTurn?.endedAt ?? null
  world.c.chat.send(id, text)
  await expect.poll(() => (latest(world, id)?.status !== 'busy' ? latest(world, id)?.lastTurn?.endedAt ?? null : before), { timeout: 15_000 }).not.toBe(before)
}

export const textOf = (messages: readonly TranscriptMessage[]): string =>
  messages.flatMap((m) => m.blocks.map((b) => ('text' in b ? b.text : b.type === 'tool_use' ? `[tool ${b.name}]` : ''))).join('\n')

/** The journal on disk, whole. */
export function journalText(world: World, id: SessionId): string {
  const folder = readdirSync(world.journals).find((f) => existsSync(join(world.journals, f, `${id}.jsonl`)))
  return folder === undefined ? '' : readFileSync(join(world.journals, folder, `${id}.jsonl`), 'utf8')
}

const rpc = (dir: '>' | '<', msg: Record<string, unknown>): Entry => ({ dir, t: 0, msg: { jsonrpc: '2.0', ...msg } })

const chunk = (id: string, kind: 'user_message_chunk' | 'agent_message_chunk', text: string): Entry =>
  rpc('<', { method: 'session/update', params: { sessionId: id, update: { sessionUpdate: kind, content: { type: 'text', text }, ...(kind === 'agent_message_chunk' ? { messageId: `m-${text.length}` } : {}) } } })

/** A recording of `session/list` and `session/load`: what agy keeps of a conversation. */
export function keeps(
  turns: readonly { you: string; agy: string }[],
  listed: { sessionId: string; cwd: string; title: string; updatedAt: string }[] = [],
): Entry[] {
  const id = RECORDED_ID
  return [
    rpc('>', { id: 1, method: 'initialize', params: {} }),
    rpc('<', { id: 1, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, agentInfo: { version: '1.6.3' } } }),
    rpc('>', { id: 2, method: 'session/load', params: { sessionId: id } }),
    ...turns.flatMap((t) => [chunk(id, 'user_message_chunk', t.you), chunk(id, 'agent_message_chunk', t.agy)]),
    rpc('<', { id: 2, result: {} }),
    rpc('>', { id: 3, method: 'session/list', params: {} }),
    rpc('<', { id: 3, result: { sessions: listed } }),
  ]
}

export const sid = asSessionId

/** The stored row of a session. */
export const rowOf = (world: World, id: SessionId) => world.c.service['store'].getSession(id)
