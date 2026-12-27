/** The status-bar meter of an agent whose program reports its limits (`ProviderBase.usage`), read while the agent is on. */
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderUsage } from '@shared/domain/provider'
import type { StatusBarItem } from '@shared/domain/statusBar'
import { errorMessage } from '@shared/errors'
import { log } from '../../log/logger'
import type { Thresholds } from '../meterParts'
import type { StatusBarPlugin, StatusBarPluginContext } from '../types'
import { limitsPanel, meterItem, type MeterAgent } from './present'

export interface UsageMeterDeps extends MeterAgent {
  provider: ProviderId
  /** What the person's choices for this meter are kept under: never to be renamed. */
  pluginId: string
  /** The agent is switched on and may be asked; while not, nothing is read. */
  isOn: () => boolean
  read: () => Promise<ProviderUsage>
  /** Told when `isOn` may have changed; returns the way to stop listening. */
  onChanged: (listener: () => void) => () => void
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

const METER_POLL_MS = 5 * 60_000
const METER_MAX_BACKOFF_MS = 15 * 60_000

const THRESHOLD_SETTINGS: StatusBarPlugin['settings'] = [
  { kind: 'number', key: 'warnThreshold', label: 'Warning colour from (%)', default: 80, min: 0, max: 100 },
  { kind: 'number', key: 'dangerThreshold', label: 'Danger colour from (%)', default: 95, min: 0, max: 100 },
]

/** What the meter holds between reads, dropped as one when the provider or the plugin goes off. */
interface Meter {
  usage: ProviderUsage | undefined
  error: string | undefined
  timer: unknown
  delayMs: number
  inFlight: Promise<void> | null
}

const emptyMeter = (): Meter => ({ usage: undefined, error: undefined, timer: null, delayMs: METER_POLL_MS, inFlight: null })

export function createUsageMeter(deps: UsageMeterDeps): StatusBarPlugin {
  const { label } = deps
  const now = deps.now ?? (() => Date.now())
  const setT = deps.setTimeout ?? ((fn: () => void, ms: number): unknown => setTimeout(fn, ms))
  const clearT = deps.clearTimeout ?? ((h: unknown) => { clearTimeout(h as NodeJS.Timeout) })
  let ctx: StatusBarPluginContext | null = null
  let off = (): void => {}
  /** Null while nothing is read. */
  let meter: Meter | null = null

  const thresholds = (): Thresholds => {
    const { warnThreshold: warn, dangerThreshold: danger } = ctx?.settings() ?? {}
    return { warn: typeof warn === 'number' ? warn : 80, danger: typeof danger === 'number' ? danger : 95 }
  }

  const cancel = (m: Meter): void => {
    if (m.timer !== null) clearT(m.timer)
    m.timer = null
  }

  const schedule = (m: Meter, ms: number): void => {
    cancel(m)
    m.timer = setT(() => {
      m.timer = null
      void poll(m)
    }, ms)
  }

  const readInto = async (m: Meter): Promise<void> => {
    try {
      const usage = await deps.read()
      Object.assign(m, { usage, error: undefined, delayMs: METER_POLL_MS })
    } catch (e) {
      m.error = `Could not read ${label}'s usage: ${errorMessage(e).slice(0, 200)}`
      m.delayMs = Math.min(m.delayMs * 2, METER_MAX_BACKOFF_MS)
      // The error can quote the report, so only the fact is logged.
      log.warn('usage', 'an agent\'s limits could not be read', { provider: deps.provider })
    }
  }

  /** One read at a time, then the next is due; an answer for a meter that has been dropped is left alone. */
  const poll = (m: Meter): Promise<void> => {
    if (m.inFlight !== null) return m.inFlight
    cancel(m)
    m.inFlight = readInto(m).finally(() => {
      m.inFlight = null
      if (meter !== m) return
      schedule(m, m.delayMs)
      ctx?.changed()
    })
    ctx?.changed()
    return m.inFlight
  }

  const sync = (): void => {
    const wanted = ctx !== null && deps.isOn()
    if (wanted === (meter !== null)) return
    if (meter !== null) cancel(meter)
    meter = wanted ? emptyMeter() : null
    if (meter !== null) schedule(meter, 0)
    ctx?.changed()
  }

  const items = (): Omit<StatusBarItem, 'pluginId'>[] => {
    if (meter === null) return []
    const { usage, error } = meter
    const hasLimits = usage !== undefined && usage.windows.length > 0
    // An agent may have none to report, as when nobody is signed in to what sets them.
    if (usage !== undefined && !hasLimits && error === undefined) return []
    if (hasLimits) return [{ ...meterItem(deps, { usage, error }, thresholds(), now()), busy: meter.inFlight !== null }]
    if (error !== undefined) return [{ id: 'usage', icon: 'alert', text: `${label}: unavailable`, title: error, tone: 'normal', action: { kind: 'panel' }, detail: [] }]
    return [{ id: 'usage', icon: 'gauge', text: label, title: `Loading ${label} usage…`, tone: 'normal', busy: true, action: { kind: 'none' }, detail: [] }]
  }

  return {
    id: deps.pluginId,
    provider: deps.provider,
    name: `${label} usage`,
    description: `${label}’s limits in the status bar, with every limit on hover and a dashboard on click. Asks \`${deps.command}\` while ${label} is switched on.`,
    defaultEnabled: true,
    settings: THRESHOLD_SETTINGS,
    start: (c) => {
      ctx = c
      off = deps.onChanged(sync)
      sync()
    },
    stop: () => {
      off()
      ctx = null
      sync()
    },
    settingsChanged: () => { ctx?.changed() },
    items,
    refresh: () => (meter === null ? Promise.resolve() : poll(meter)),
    panel: () => {
      if (meter === null) return Promise.resolve(null)
      const { usage, error } = meter
      return Promise.resolve(limitsPanel(deps, usage === undefined ? undefined : { usage, error }, error, thresholds(), now()))
    },
  }
}
