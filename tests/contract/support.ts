/**
 * What the contract's clause files share: the harness types, the tree helpers, and the listener that
 * records every event the bridge delivers. Imports nothing from Node or the DOM (it runs under both
 * Vitest configs), and nothing from either implementation.
 */
import type { ApiaryApi } from '@shared/api'
import type { ContextMenuParamsLike, EditCommand } from '@shared/domain/contextMenu'
import type { TestContext } from 'vitest'
import { IPC, type EventKey, type IpcKey, type PayloadOf } from '@shared/ipc/contract'
import { asSessionId, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { ProjectNode, SessionNode } from '@shared/types'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'

export interface BridgeOptions {
  /** Whether the standard sessions start imported into the tree (default true). */
  imported?: boolean
  /** Adds one more session, in the "work-a" folder, with this many transcript messages. */
  longSessionMessages?: number
  /** A session some other process (a terminal outside the app) is already running. */
  liveSession?: SessionId
  /** The native folder picker is dismissed instead of answering with `Bridge.folders.picked`. */
  cancelPicker?: boolean
}

export interface Bridge {
  api: ApiaryApi
  /**
   * Folder paths the implementation uses, for the calls that take one. `workA` and `workB` are plain
   * folders; `repo` is a repository (on `main`, with an `origin` that also has `release/1`) whose
   * worktree `worktree` is on `feature/wt`; `picked` is what the folder picker answers.
   * A clause passes them back and never looks inside them.
   */
  folders: { workA: string; workB: string; repo: string; worktree: string; picked: string }
  /** The addresses the app asked the operating system to open, in order. */
  openedUrls(): string[]
  /** The text the app asked the operating system's clipboard to hold, in order. */
  copied(): string[]
  /** The edits the window was asked to make, in order, as main ran them (`editCommand`). */
  editing(): EditCommand[]
  /** How many times the window under test has closed (it stays usable: a clause never needs it after). */
  windowsClosed(): number
  /** A right-click the page does not answer itself, as Chromium reports it to main. */
  rightClick(params: ContextMenuParamsLike): void
  /** What happens in the world outside the app, which no call can cause. */
  outside: {
    /** Claude writes a new session's file in work-a. Nothing watches the disk here, so only a rescan can find it. */
    writeSession(sessionId: string, title: string): Promise<void>
    /** The person clicks the window's X (or presses Cmd+W): the operating system asks it to close. */
    clickWindowClose(): Promise<void>
    /** A link named `name` appears in home that leads to a folder outside it. */
    linkOutsideHome(name: string): Promise<void>
    /** A provider's program is uninstalled from the machine the window shows. */
    removeProgram(provider: ProviderId): Promise<void>
    /** A newer Apiary records the session as an agent's this build does not know. */
    recordAsUnknownAgent(sessionId: string): Promise<void>
    /** A commit is made in the repository's `main` (in a terminal, say) and not pushed. */
    commitLocally(): Promise<void>
    /** Someone else pushes a commit to `origin/main`; this clone does not know until it fetches. */
    advanceRemote(): Promise<void>
    /** A home machine called `client` connects to this one over remote access (it shows in Settings' list of who is connected). */
    remoteClientConnects(client: string): Promise<void>
    /** A running resident's claude calls Apiary's `open_session` tool for `sessionId` (resolves once the tool answered). */
    residentOpensSession(residentId: string, sessionId: string): Promise<void>
  }
  /**
   * Set only when the window under test is a home window showing a work machine
   * (`integration/remoteContract.test.ts`): the channels that window cannot use (`unavailable`
   * scope). A clause that needs one, or a behaviour a copied window does not have, skips itself
   * with `skipOnRemote`.
   */
  remote?: {
    unavailable: ReadonlySet<IpcKey>
    /** Pretends this machine has VS Code at `path` (null: none); what it was asked to launch is recorded in `launched`. */
    /** The `send`s the work machine's dispatcher received from this window, in order (a call that crossed the socket). */
    sentToWorkMachine(): { key: string; args: unknown[] }[]
    /** The calls with an answer that it received from this window, by name. */
    askedOfWorkMachine(): string[]
    homeVsCode: { setPath(path: string | null): void; launched: { command: string; args: string[] }[] }
  }
  cleanup(): void | Promise<void>
}

/**
 * Skips the running clause when the bridge is a remote window and `reason` applies: always, or only
 * when the clause calls one of `keys` and that key is `unavailable` there. One line of reason, for
 * the person reading the skip list.
 */
export function skipOnRemote(t: TestContext, bridge: Bridge, reason: string, ...keys: IpcKey[]): void {
  const remote = bridge.remote
  if (remote === undefined) return
  if (keys.length === 0 || keys.some((key) => remote.unavailable.has(key))) t.skip(reason)
}

export type MakeBridge = (options: BridgeOptions) => Promise<Bridge>

/** What a clause file is handed: the bridge under test (fresh for every test) and what it has said. */
export interface Ctx {
  readonly api: ApiaryApi
  readonly bridge: Bridge
  readonly heard: Heard
  /** Replaces the bridge with a fresh one made with `options` (for a test that needs a different start). */
  restart(options: BridgeOptions): Promise<void>
}

/** Every event the bridge delivers, recorded through its own `on…` subscriptions. */
export interface Heard {
  /** How many times `event` has been delivered since the bridge was made or `reset()`. */
  count(event: EventKey): number
  /** What each delivery carried, in order. */
  payloads<K extends EventKey>(event: K): PayloadOf<K>[]
  /** Forgets everything heard so far. */
  reset(): void
  stop(): void
}

type Subscribe = (cb: (...args: never[]) => void) => () => void

function subscriptionOf(api: ApiaryApi, key: string): Subscribe {
  const name = `on${key.charAt(0).toUpperCase()}${key.slice(1)}`
  const found = Object.entries(api).find(([k]) => k === name)?.[1]
  if (typeof found !== 'function') throw new Error(`window.apiary has no ${name}`)
  return found as Subscribe
}

export function listen(api: ApiaryApi): Heard {
  let log: { event: string; args: unknown[] }[] = []
  const offs = Object.entries(IPC)
    .filter(([, spec]) => spec.kind === 'event')
    .map(([key]) => subscriptionOf(api, key)((...args: never[]) => { log.push({ event: key, args }) }))
  return {
    count: (event) => log.filter((e) => e.event === event).length,
    payloads: <K extends EventKey>(event: K) => log.filter((e) => e.event === event).map((e) => e.args as PayloadOf<K>),
    reset: () => { log = [] },
    stop: () => { for (const off of offs) off() },
  }
}

export interface Flat { session: SessionNode; folder: ProjectNode }

export function flatten(nodes: ProjectNode[]): Flat[] {
  return nodes.flatMap((folder) => [
    ...folder.sessions.map((session) => ({ session, folder })),
    ...flatten(folder.children),
  ])
}

export const titles = (tree: ProjectNode[]): string[] => flatten(tree).map((f) => f.session.title).sort()
export const sessionOf = (tree: ProjectNode[], id: string): Flat | undefined =>
  flatten(tree).find((f) => f.session.sessionId === id)

export const LONG_SESSION = { id: asSessionId('55555555-5555-5555-5555-555555555555'), title: 'Long paging session' } as const

/** What the contract seeds both implementations with, for clarity at the call sites. */
export const STANDARD_TITLES = Object.values(STD).map((s) => s.title)
