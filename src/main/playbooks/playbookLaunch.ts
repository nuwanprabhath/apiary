import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Playbook, PlaybookSessionInfo } from '@shared/playbooks/types'
import { PLAYBOOKS_SERVER } from '@shared/playbooks/followingHeader'
import { parseRepoWebLocation } from '@shared/mentions/repoWebLocation'
import { errorMessage } from '@shared/errors'
import { ensurePrivateDir, writePrivateJson } from '../fs/atomicWrite'
import { fireAndForget } from '../log/fireAndForget'
import { log } from '../log/logger'
import { originUrl } from '../plugins/remote'
import type { PlaybookServer } from './playbookServer'

export interface PlaybookLaunch {
  /**
   * Called before a claude starts in `cwd` for `sessionKey` (session id or new: pty id). Every
   * session gets the server (escalation); `playbooks` says whether its project has any. Null when
   * the server could not be set up.
   */
  prepare(cwd: string, sessionKey: string): Promise<{ mcpConfigPath: string; playbooks: boolean } | null>
  /** Called when that process exits: revokes the token, deletes the file, stops the server when none is left. */
  release(sessionKey: string): void
  /** For the chip: whether the running process got playbooks, and the project's playbooks. `fresh` reads the folder's remote again. */
  info(sessionKey: string, cwd: string | null, fresh?: boolean): Promise<PlaybookSessionInfo>
}

/** What the container holds: the launch, plus following a chat onto the session `/clear` moved it to, and quitting. */
export interface PlaybookLauncher extends PlaybookLaunch {
  /** The process now answers to `to` (a chat moved by `/clear`); its token and file stay. */
  rekey(from: string, to: string): void
  /** `info` for a session by id alone, its folder looked up (`playbooksSessionInfo`). */
  sessionInfo(sessionId: string, fresh?: boolean): Promise<PlaybookSessionInfo>
  /** Revokes every token, deletes every file and stops the server (quit). */
  dispose(): Promise<void>
}

export interface PlaybookLaunchDeps {
  server: PlaybookServer
  playbooks: {
    forProject(project: string): Playbook[]
    /** Whether any enabled playbook applies in some project: with none, a launch asks git nothing. */
    anyApplies(): boolean
    isPaused(sessionId: string): boolean
    lastFollowedIn(sessionId: string): string | null
  }
  /** `userData/playbooks/sessions`: emptied here, at startup, so a crash's files (revoked tokens) go. */
  dir: string
  /** The `origin` URL of a folder, or null; `git remote get-url origin` unless a test passes one. */
  originOf?: (cwd: string) => Promise<string | null>
  /** The other keys a process on `sessionId` runs under: a new session's terminal keeps its `new:` pty id. */
  keysOn?: (sessionId: string) => string[]
  /** The recorded folder of a session, or null for one Apiary does not know. */
  cwdOf?: (sessionId: string) => string | null
  now?: () => number
}

const PROJECT_TTL_MS = 60_000

/** One running process that was given playbooks: the caller id its token was issued under, its file, its project. */
interface Entry { caller: string; file: string; project: string | null }

/**
 * The GitLab project path of a remote URL (`group/sub/project`), or null for GitHub, a local path
 * or anything that is not recognisably a forge.
 */
export function gitlabProjectOf(remote: string | null): string | null {
  const location = remote === null ? null : parseRepoWebLocation(remote)
  if (location?.forge !== 'gitlab') return null
  return new URL(location.webUrl).pathname.replace(/^\/+/, '')
}

/**
 * Gives a `claude` that starts in a GitLab project with enabled playbooks a token for the playbooks
 * server, in a 0600 MCP config under `dir`, and takes it back when that process exits. The server
 * listens from the first such launch until the last one is released. Never throws from `prepare`:
 * a launch without playbooks is better than no launch.
 */
export function createPlaybookLaunch(deps: PlaybookLaunchDeps): PlaybookLauncher {
  const { server, playbooks, dir, originOf = (cwd) => originUrl(cwd), keysOn = () => [], cwdOf = () => null, now = Date.now } = deps
  /** Session key (pty id or session id) → what it was given. */
  const entries = new Map<string, Entry>()
  /** Invalidated by age: an entry older than `PROJECT_TTL_MS` is read from git again; a fresh read (the chip's Refresh) skips it. */
  const projectCache = new Map<string, { project: string | null; at: number }>()
  /** Prepares between their first await and their entry, so the server is not stopped under them. */
  let preparing = 0
  rmSync(dir, { recursive: true, force: true })

  const projectOf = async (cwd: string, fresh = false): Promise<string | null> => {
    const cached = projectCache.get(cwd)
    if (!fresh && cached !== undefined && now() - cached.at < PROJECT_TTL_MS) return cached.project
    const project = gitlabProjectOf(await originOf(cwd))
    projectCache.set(cwd, { project, at: now() })
    return project
  }

  const stopWhenIdle = (): void => {
    if (entries.size === 0 && preparing === 0) fireAndForget(server.server.stop(), 'playbooks')
  }

  const drop = (key: string): void => {
    const entry = entries.get(key)
    if (entry === undefined) return
    entries.delete(key)
    server.revoke(entry.caller)
    rmSync(entry.file, { force: true })
  }

  const give = async (cwd: string, key: string): Promise<{ mcpConfigPath: string; playbooks: boolean }> => {
    // With nothing that could apply, a launch asks git nothing: it still gets the server, for escalation.
    const found = playbooks.anyApplies() ? await projectOf(cwd).catch((e: unknown) => { log.warn('playbooks', 'no playbooks: git failed', { key, error: errorMessage(e) }); return null }) : null
    const enabled = found === null ? [] : playbooks.forProject(found)
    const project = enabled.length === 0 ? null : found
    const url = await server.server.start()
    drop(key)
    ensurePrivateDir(dir)
    const file = join(dir, `${randomBytes(12).toString('hex')}.json`)
    // A new session's terminal has no session id yet, so its escalations wait until it has.
    const token = server.issue(key, project, key.startsWith('new:') ? null : key)
    writePrivateJson(file, { mcpServers: { [PLAYBOOKS_SERVER]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } })
    entries.set(key, { caller: key, file, project })
    log.info('playbooks', 'session given the server', { key, playbooks: enabled.map((p) => p.id) })
    return { mcpConfigPath: file, playbooks: project !== null }
  }

  const release = (key: string): void => {
    if (!entries.has(key)) return
    drop(key)
    stopWhenIdle()
  }

  const info = async (key: string, cwd: string | null, fresh = false): Promise<PlaybookSessionInfo> => {
    const entry = entries.get(key) ?? keysOn(key).map((k) => entries.get(k)).find((e) => e !== undefined)
    const project = cwd === null ? (entry?.project ?? null) : await projectOf(cwd, fresh).catch(() => entry?.project ?? null)
    const list = project === null ? [] : playbooks.forProject(project).map((p) => ({ id: p.id, name: p.name, mode: p.mode }))
    // A follow is recorded under the caller's key, which for a new session is its `new:` pty id.
    const lastFollowed = [key, ...keysOn(key)].map((k) => playbooks.lastFollowedIn(k)).find((n) => n !== null) ?? null
    return { launchedWith: entry?.project !== undefined && entry.project !== null, project, playbooks: list, paused: playbooks.isPaused(key), lastFollowed }
  }

  return {
    async prepare(cwd, key) {
      // A process started again under the same key (a respawn) replaces what the old one had.
      drop(key)
      preparing += 1
      try {
        return await give(cwd, key)
      } catch (e) {
        log.warn('playbooks', 'launch without playbooks', { key, error: errorMessage(e) })
        return null
      } finally {
        preparing -= 1
        stopWhenIdle()
      }
    },
    release,
    info,
    sessionInfo: (sessionId, fresh = false) => info(sessionId, cwdOf(sessionId), fresh),
    rekey(from, to) {
      const entry = entries.get(from)
      if (entry === undefined || from === to) return
      drop(to)
      entries.delete(from)
      entries.set(to, entry)
    },
    async dispose() {
      for (const key of [...entries.keys()]) drop(key)
      await server.server.stop()
    },
  }
}
