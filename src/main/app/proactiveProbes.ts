import type { Presence } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { derivePresence, type PresenceProbe } from '../proactive/presence'

/** The parts of Electron's `powerMonitor` the probes read. */
/** The tab the window shows in its first pane that shows one, from the layout the window last reported; null when none. */
export function frontTabOf(layout: { panes: { activeTab: string | null }[] } | undefined): string | null {
  return layout?.panes.find((p) => p.activeTab !== null)?.activeTab ?? null
}

export interface PowerSource {
  getSystemIdleTime(): number
  on(event: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume', listener: () => void): unknown
  off(event: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume', listener: () => void): unknown
}

/** Whether Apiary's window is in front, and which tab shows. */
export interface FocusSource {
  focused(): boolean
  /** The session the front window's front tab shows, or null. */
  frontSessionId(): string | null
  onChange(listener: () => void): () => void
}

export interface ProbeDeps {
  powerMonitor: PowerSource
  focus: FocusSource
  /** Asked before anything is read, and again when consent changes. */
  gate: { allows(feature: 'presenceDetection'): boolean; onChange(listener: () => void): () => void }
  settings: () => ProactiveSettings
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
  onChange: (prev: Presence, next: Presence) => void
}

const PROBE_MS = 30_000
const POWER_EVENTS = ['lock-screen', 'unlock-screen', 'suspend', 'resume'] as const

/** Reads idle time, lock, sleep and focus every 30 s, only while away detection is on and consented; keeps the current state only. */
export class PresenceProbes {
  private timer: unknown = null
  private current: Presence
  private locked = false
  private asleep = false
  private asleepSince: number | null = null
  private lastInputAt: number | null = null
  private idleSeconds: number | null = null
  private listening = false
  /** The session id → when the front tab last showed it while Apiary was in front. */
  private readonly seen = new Map<string, number>()
  private readonly offs: (() => void)[] = []
  private readonly onLock = (): void => { this.locked = true; this.update() }
  private readonly onUnlock = (): void => { this.locked = false; this.lastInputAt = this.d.now(); this.update() }
  private readonly onSuspend = (): void => { this.asleep = true; this.asleepSince = this.d.now(); this.update() }
  private readonly onResume = (): void => { this.asleep = false; this.asleepSince = null; this.update() }

  constructor(private readonly d: ProbeDeps) {
    this.current = derivePresence(this.probe(), d.settings(), new Date(d.now()))
  }

  presence(): Presence { return this.current }

  /** When the person last had this session in front, or null. */
  seenAt(sessionId: string): number | null { return this.seen.get(sessionId) ?? null }

  start(): void {
    this.offs.push(this.d.gate.onChange(() => { this.reconcile() }), this.d.focus.onChange(() => { this.update() }))
    this.reconcile()
    this.arm()
  }

  /** The settings changed: listeners follow `awayDetection.enabled` at once, not at the next sample. */
  refresh(): void { this.reconcile() }

  stop(): void {
    if (this.timer !== null) this.d.clearTimer(this.timer)
    this.timer = null
    this.unlisten()
    for (const off of this.offs.splice(0)) off()
  }

  private arm(): void {
    this.timer = this.d.setTimer(() => { this.timer = null; this.sample(); this.arm() }, PROBE_MS)
  }

  /** Power listeners exist only while the feature is allowed. */
  private reconcile(): void {
    const on = this.d.settings().awayDetection.enabled && this.d.gate.allows('presenceDetection')
    if (on && !this.listening) {
      const { powerMonitor } = this.d
      powerMonitor.on('lock-screen', this.onLock)
      powerMonitor.on('unlock-screen', this.onUnlock)
      powerMonitor.on('suspend', this.onSuspend)
      powerMonitor.on('resume', this.onResume)
      this.listening = true
    } else if (!on) {
      this.unlisten()
      this.idleSeconds = null
      this.locked = false
      this.asleep = false
    }
    this.update()
  }

  private unlisten(): void {
    if (!this.listening) return
    const { powerMonitor } = this.d
    const handlers = { 'lock-screen': this.onLock, 'unlock-screen': this.onUnlock, suspend: this.onSuspend, resume: this.onResume }
    for (const e of POWER_EVENTS) powerMonitor.off(e, handlers[e])
    this.listening = false
  }

  private sample(): void {
    const { gate, powerMonitor } = this.d
    this.reconcile()
    if (!this.d.settings().awayDetection.enabled || !gate.allows('presenceDetection')) return
    this.idleSeconds = powerMonitor.getSystemIdleTime()
    if (this.idleSeconds < PROBE_MS / 1000) this.lastInputAt = this.d.now() - this.idleSeconds * 1000
    this.update()
  }

  private probe(): PresenceProbe {
    const { focus } = this.d
    return {
      idleSeconds: this.idleSeconds, locked: this.locked, asleep: this.asleep, asleepSince: this.asleepSince,
      focused: focus.focused(), frontSessionId: focus.focused() ? focus.frontSessionId() : null, lastInputAt: this.lastInputAt,
    }
  }

  private update(): void {
    const probe = this.probe()
    const allowed = this.d.settings().awayDetection.enabled && this.d.gate.allows('presenceDetection')
    if (allowed && probe.focused && probe.frontSessionId !== null) this.seen.set(probe.frontSessionId, this.d.now())
    const s = this.d.settings()
    const next = derivePresence(probe, allowed ? s : { ...s, awayDetection: { ...s.awayDetection, enabled: false } }, new Date(this.d.now()))
    const prev = this.current
    this.current = next
    if (prev.kind !== next.kind) this.d.onChange(prev, next)
  }
}
