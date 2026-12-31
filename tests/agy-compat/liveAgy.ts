import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node-pty'
import { vi } from 'vitest'
import { isRecord } from '@shared/guards'
import { renderScreen } from '../../src/main/pty/screen'
import { greet, startAcpClient } from '../../src/main/providers/acp/acpConversations'
import { antigravityDialect } from '../../src/main/providers/antigravity/dialect'
import type { AgentProcess } from '../../src/main/providers/program/agentProgram'
import type { AcpClient } from '../../src/main/providers/acp/acpClient'

/** `agy acp` with its conversations kept in `$0`'s folder, not the person's; every other command unchanged. */
const LAUNCHER = `#!/bin/sh
if [ "$1" = acp ]; then shift; exec agy acp --gemini-dir "$(dirname "$0")/gemini" "$@"; fi
exec agy "$@"
`

/** The same with every connection refused, for this one process. */
const OFFLINE_LAUNCHER = `#!/bin/sh
export HTTPS_PROXY=http://127.0.0.1:9 https_proxy=http://127.0.0.1:9
exec "$(dirname "$0")/agy" "$@"
`

/** One running `agy acp`, started and greeted the way Apiary does it. */
export interface LiveAgy {
  client: AcpClient
  /** What its `initialize` answer says it is. */
  version: string | null
  /** The `session/update` payloads it sent, in order. */
  updates: unknown[]
}

/** The installed `agy` in a scratch folder. Starts nothing until `open`. */
export class AgyLab {
  private readonly root = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-agy-compat-')))
  private running: AgentProcess | null = null
  readonly cwd = join(this.root, 'work')
  readonly launcher = join(this.root, 'agy')
  private readonly offlineLauncher = join(this.root, 'agy-offline')
  /** Answers `session/request_permission`; a test sets it before its prompt. */
  answerPermission: (params: unknown) => unknown = () => ({ outcome: { outcome: 'cancelled' } })

  constructor() {
    mkdirSync(this.cwd)
    writeFileSync(this.launcher, LAUNCHER)
    chmodSync(this.launcher, 0o755)
    writeFileSync(this.offlineLauncher, OFFLINE_LAUNCHER)
    chmodSync(this.offlineLauncher, 0o755)
  }

  /** Ends the one before: two on one conversation lose a turn. */
  async open(offline = false): Promise<LiveAgy> {
    await this.stop()
    const binary = offline ? this.offlineLauncher : this.launcher
    const updates: unknown[] = []
    const { process, client } = await startAcpClient(antigravityDialect, { binary: () => binary, searchPath: false, isolation: null }, { cwd: this.cwd, owner: 'agy-compat', mode: 'manual' }, {
      onNotification: (method, params) => { if (method === 'session/update' && isRecord(params)) updates.push(params.update) },
      onRequest: (method, params) => (method === 'session/request_permission'
        ? Promise.resolve(this.answerPermission(params))
        : Promise.reject(new Error(`agy asked for ${method}, which Apiary never offers`))),
    })
    this.running = process
    const hello = await greet(antigravityDialect, client)
    const agent = isRecord(hello) && isRecord(hello.agentInfo) ? hello.agentInfo : {}
    return { client, updates, version: typeof agent.version === 'string' ? agent.version : null }
  }

  /** The screen `agy` opens with in a folder it does not know. It is never answered: what the person trusts stays as it is. */
  async trustQuestion(): Promise<string> {
    let raw = ''
    const pty = spawn('agy', [], { name: 'xterm-256color', cols: 120, rows: 40, cwd: this.cwd, env: process.env })
    pty.onData((data) => { raw += data })
    try {
      return await vi.waitFor(async () => {
        const screen = await renderScreen(raw)
        if (!/trust the contents[\s\S]*navigate/i.test(screen)) throw new Error(`no trust question; the screen:\n${screen}`)
        return screen
      }, { timeout: 30_000, interval: 250 })
    } finally {
      pty.kill()
    }
  }

  async stop(): Promise<void> {
    const process = this.running
    this.running = null
    await process?.stop()
  }

  async close(): Promise<void> {
    await this.stop()
    rmSync(this.root, { recursive: true, force: true })
  }
}
