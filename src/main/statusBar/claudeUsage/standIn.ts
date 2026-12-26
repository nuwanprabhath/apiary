import { parseRateLimits } from './limits'
import type { UsageSource } from './usageCommand'

/**
 * `APIARY_FAKE_USAGE` (test-only): the usage plugin shows this JSON, shaped like the `rate_limits`
 * of Claude Code's usage report, and no program is started.
 */
export function usageStandIn(json: string): UsageSource {
  return {
    allowed: () => true,
    found: () => true,
    looked: () => true,
    version: () => null,
    onAllowedChanged: () => () => {},
    read: async () => {
      const limits = parseRateLimits(JSON.parse(json), Date.now())
      return limits === null ? { kind: 'none', version: null } : { kind: 'limits', limits }
    },
  }
}
