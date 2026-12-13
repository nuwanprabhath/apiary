import type { FocusSource, PowerSource, PresenceProbes } from './proactiveProbes'

/** What only Electron supplies to the presence probes. */
export interface ProbeEnv {
  powerMonitor: PowerSource
  focus: FocusSource
}

/** Holds the presence probes only while proactive mode is on: built at `start` and dropped at `stop`, so an off mode reads nothing. */
export class ProbeHost {
  private env: ProbeEnv | null = null
  private current: PresenceProbes | null = null

  constructor(private readonly build: (env: ProbeEnv) => PresenceProbes) {}

  get probes(): PresenceProbes | null { return this.current }

  /** Electron's side, handed in once windows exist; null when the app stops. */
  attach(env: ProbeEnv | null): void { this.env = env }

  start(): void {
    if (this.current !== null || this.env === null) return
    this.current = this.build(this.env)
    this.current.start()
  }

  stop(): void {
    this.current?.stop()
    this.current = null
  }
}
