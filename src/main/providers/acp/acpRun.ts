/** The one process a chat runs at a time: started, replaced and ended. */
import type { ChatPermissionMode } from '@shared/domain/chat'
import type { AcpClient, AcpClientDeps } from './acpClient'
import { startAcpClient, type AcpStartDeps } from './acpConversations'
import type { AgentProcess } from '../program/agentProgram'
import { START_STOPPED } from '../program/words'
import type { AcpDialect } from './dialect'

export interface AcpLink { client: AcpClient; process: AgentProcess }

export class AcpRun {
  link: AcpLink | null = null
  /** Rises when the process is replaced, so what the old one still says is dropped. */
  generation = 0
  /** Nothing starts any more. */
  closing = false
  /** What the running process was started in. */
  mode: ChatPermissionMode = 'manual'
  /** The process being started; `gone` waits for it, so that none is left behind. */
  private starting: Promise<unknown> | null = null
  private ending: Promise<void> = Promise.resolve()

  constructor(
    private readonly dialect: AcpDialect, private readonly deps: AcpStartDeps, private readonly cwd: string,
    private readonly heard: Required<Pick<AcpClientDeps, 'onNotification' | 'onRequest' | 'onClose'>>,
  ) {}

  isNow(generation: number): boolean {
    return generation === this.generation
  }

  /** Throws once the process this start belongs to has been replaced or stopped. */
  stillWanted(generation: number): void {
    if (!this.isNow(generation) || this.closing) throw new Error(START_STOPPED)
  }

  async start(generation: number, owner: string, mode: ChatPermissionMode): Promise<AcpLink> {
    this.mode = mode
    const { heard } = this
    const starting = startAcpClient(this.dialect, this.deps, { cwd: this.cwd, owner, mode }, {
      onNotification: (method, params) => { if (this.isNow(generation)) heard.onNotification(method, params) },
      onRequest: (method, params) => (this.isNow(generation) ? heard.onRequest(method, params) : Promise.reject(new Error(START_STOPPED))),
      onClose: (reason) => { if (this.isNow(generation)) heard.onClose(reason) },
    })
    this.starting = starting
    const link = await starting
    this.starting = null
    if (!this.isNow(generation) || this.closing) await this.end(link)
    this.stillWanted(generation)
    this.link = link
    return link
  }

  /** From here on nothing the process says is heard. */
  unlink(): AcpLink | null {
    const { link } = this
    this.generation += 1
    this.link = null
    return link
  }

  /** Ends a process; without one, waits for whichever is ending. */
  end(link: AcpLink | null): Promise<void> {
    if (link !== null) this.ending = link.process.stop()
    return this.ending
  }

  /** Resolves once no process is starting, and none is left. */
  async gone(): Promise<void> {
    if (this.starting !== null) await this.starting.then(() => {}, () => {})
    await this.ending
  }
}
