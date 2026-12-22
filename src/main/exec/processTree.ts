import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { ExecFn } from './run'

export interface ProcessRow { pid: number; ppid: number; pgid: number }

/** What a process had started when it was recorded: every descendant, and the process groups they lead or joined. */
export interface TreeSnapshot { root: number; pids: number[]; groups: number[]; ownGroupPids: number[] }

/** `ps -A -o pid=,ppid=,pgid=` output (the same columns on macOS and Linux) as rows. */
export function parsePs(text: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of text.split('\n')) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number)
    if (pid !== undefined && ppid !== undefined && pgid !== undefined && Number.isInteger(pid) && Number.isInteger(ppid) && Number.isInteger(pgid) && pid > 0) rows.push({ pid, ppid, pgid })
  }
  return rows
}

/**
 * Every descendant of `root` and their groups. A group that is Apiary's own (`selfPid`'s), or 0 or 1,
 * is never in `groups`; a descendant in Apiary's group is listed in `ownGroupPids`, to be signalled alone.
 */
export function descendants(rows: ProcessRow[], root: number, selfPid: number): TreeSnapshot {
  const children = new Map<number, number[]>()
  for (const r of rows) children.set(r.ppid, [...(children.get(r.ppid) ?? []), r.pid])
  const byPid = new Map(rows.map((r) => [r.pid, r]))
  const selfGroup = byPid.get(selfPid)?.pgid ?? selfPid
  const pids: number[] = []
  const queue = [...(children.get(root) ?? [])]
  while (queue.length > 0) {
    const pid = queue.shift() as number
    if (pid === selfPid || pids.includes(pid)) continue
    pids.push(pid)
    queue.push(...(children.get(pid) ?? []))
  }
  const groups = new Set<number>()
  const ownGroupPids: number[] = []
  for (const pid of [root, ...pids]) {
    const pgid = byPid.get(pid)?.pgid
    if (pgid === undefined) continue
    if (pgid === selfGroup) { if (pid !== root) ownGroupPids.push(pid) } else if (pgid > 1) groups.add(pgid)
  }
  return { root, pids, groups: [...groups], ownGroupPids }
}

/**
 * Only the subtrees rooted at an agent (a pid in `agents`) below `root`. A group any other process
 * under `root` is in (the shell's, a job the user left in it) is never signalled whole: its members
 * from an agent's subtree are listed alone instead.
 */
function agentSubtrees(rows: ProcessRow[], root: number, agents: ReadonlySet<number>, selfPid: number): TreeSnapshot {
  const all = descendants(rows, root, selfPid)
  const inside = new Set<number>()
  for (const agent of all.pids.filter((p) => agents.has(p))) {
    inside.add(agent)
    for (const p of descendants(rows, agent, selfPid).pids) inside.add(p)
  }
  const byPid = new Map(rows.map((r) => [r.pid, r]))
  const selfGroup = byPid.get(selfPid)?.pgid ?? selfPid
  const shared = new Set([root, ...all.pids].filter((p) => !inside.has(p)).map((p) => byPid.get(p)?.pgid))
  const groups = new Set<number>()
  const alone: number[] = []
  for (const pid of inside) {
    const pgid = byPid.get(pid)?.pgid
    if (pgid === undefined) continue
    if (pgid === selfGroup || pgid <= 1 || shared.has(pgid)) alone.push(pid)
    else groups.add(pgid)
  }
  return { root, pids: [...inside], groups: [...groups], ownGroupPids: alone }
}

/** The pids Claude Code keeps a `<pid>.json` for in `~/.claude/sessions`: its running claude processes. None when unreadable. */
export async function recordedClaudePids(dir = join(homedir(), '.claude', 'sessions')): Promise<number[]> {
  try {
    return (await readdir(dir)).flatMap((f) => {
      const m = /^(\d+)\.json$/.exec(f)
      return m?.[1] === undefined ? [] : [Number(m[1])]
    })
  } catch {
    return []
  }
}

export interface ProcessTreeDeps {
  exec: ExecFn
  selfPid?: number
  /** `process.kill`; a negative pid is a group. Throws when nothing is there (ESRCH). */
  kill?: (pid: number, signal: NodeJS.Signals | 0) => void
  sleep?: (ms: number) => Promise<void>
}

/** How long a group has between SIGTERM and SIGKILL. */
const REAP_GRACE_MS = 2000
const REAP_POLL_MS = 50
/** How long a SIGKILLed group gets to be torn down and collected by init before `reap` resolves. */
const REAP_KILL_WAIT_MS = 500
/**
 * `ps -A` takes 33 ms on an idle M4 Mac with 620 processes, and took 1.4 s on the same Mac under a
 * test suite and an antivirus scan. Past this limit the kill goes ahead with nothing recorded, and
 * the agent's tool commands run on with no owner, so it is well above the slowest one seen.
 */
const SNAPSHOT_MAX_MS = 4000

/**
 * Claude Code starts each tool command in a session of its own, so a signal to the agent or its
 * group never reaches them, and a SIGKILLed agent cannot pass one on: they are reparented to
 * launchd or init and run on with no owner. Recording the tree before the kill is the only way to
 * find them afterwards, because the parent link is gone once the agent has died.
 */
export class ProcessTree {
  private readonly selfPid: number
  private readonly kill: (pid: number, signal: NodeJS.Signals | 0) => void
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: ProcessTreeDeps) {
    this.selfPid = deps.selfPid ?? process.pid
    this.kill = deps.kill ?? ((pid, signal) => { process.kill(pid, signal) })
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
  }

  /** One `ps` of the whole machine; null when it failed or took over `SNAPSHOT_MAX_MS`, so a kill is never held up by it. */
  async snapshot(root: number, agents?: ReadonlySet<number>): Promise<TreeSnapshot | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), SNAPSHOT_MAX_MS); timer.unref() })
    try {
      const text = await Promise.race([this.deps.exec('ps', ['-A', '-o', 'pid=,ppid=,pgid='], '/'), late])
      if (text === null) throw new Error('ps took too long')
      const rows = parsePs(text)
      return agents === undefined ? descendants(rows, root, this.selfPid) : agentSubtrees(rows, root, agents, this.selfPid)
    } catch (e) {
      log.warn('exec', 'could not record a process tree before a kill', { error: errorMessage(e).slice(0, 120) })
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /** SIGTERM to each recorded group still there, then SIGKILL after `graceMs` (or once `hurry.now` is set) to those that stayed; resolves once they are gone (or `REAP_KILL_WAIT_MS` later), with how many were signalled. */
  async reap(snap: TreeSnapshot, graceMs = REAP_GRACE_MS, hurry: { now: boolean } = { now: false }): Promise<number> {
    const targets = [...snap.groups.map((g) => -g), ...snap.ownGroupPids]
    const live = targets.filter((t) => this.signal(t, 'SIGTERM'))
    if (live.length === 0) return 0
    log.info('exec', 'ending what a stopped process left running', { groups: snap.groups.length, processes: snap.pids.length })
    for (let waited = 0; waited < graceMs && !hurry.now && live.some((t) => this.signal(t, 0)); waited += REAP_POLL_MS) await this.sleep(REAP_POLL_MS)
    const killed = live.filter((t) => this.signal(t, 0) && this.signal(t, 'SIGKILL'))
    for (let waited = 0; waited < REAP_KILL_WAIT_MS && killed.some((t) => this.signal(t, 0)); waited += REAP_POLL_MS) await this.sleep(REAP_POLL_MS)
    return live.length
  }

  private signal(target: number, sig: NodeJS.Signals | 0): boolean {
    try { this.kill(target, sig); return true } catch { return false }
  }
}
