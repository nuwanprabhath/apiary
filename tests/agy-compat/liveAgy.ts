import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isRecord } from '@shared/guards'
import { initializeAgy, startAgy } from '../../src/main/providers/antigravity/conversations'
import type { AcpProcess } from '../../src/main/providers/acp/acpProcess'
import type { AcpClient } from '../../src/main/providers/acp/acpClient'

/** `agy acp` with its conversations kept in `$0`'s folder, not the person's; every other command unchanged. */
const LAUNCHER = `#!/bin/sh
if [ "$1" = acp ]; then shift; exec agy acp --gemini-dir "$(dirname "$0")/gemini" "$@"; fi
exec agy "$@"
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
  private running: AcpProcess | null = null
  readonly cwd = join(this.root, 'work')
  readonly launcher = join(this.root, 'agy')
  /** Answers `session/request_permission`; a test sets it before its prompt. */
  answerPermission: (params: unknown) => unknown = () => ({ outcome: { outcome: 'cancelled' } })

  constructor() {
    mkdirSync(this.cwd)
    writeFileSync(this.launcher, LAUNCHER)
    chmodSync(this.launcher, 0o755)
  }

  /** Ends the one before: two on one conversation lose a turn. */
  async open(): Promise<LiveAgy> {
    await this.stop()
    const updates: unknown[] = []
    const { process, client } = startAgy({ binary: () => this.launcher, searchPath: false, isolation: null }, this.cwd, 'agy-compat', {
      onNotification: (method, params) => { if (method === 'session/update' && isRecord(params)) updates.push(params.update) },
      onRequest: (method, params) => (method === 'session/request_permission'
        ? Promise.resolve(this.answerPermission(params))
        : Promise.reject(new Error(`agy asked for ${method}, which Apiary never offers`))),
    })
    this.running = process
    const hello = await initializeAgy(client)
    const agent = isRecord(hello) && isRecord(hello.agentInfo) ? hello.agentInfo : {}
    return { client, updates, version: typeof agent.version === 'string' ? agent.version : null }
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
