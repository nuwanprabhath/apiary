/** Types for `provider-compat.mjs`, so its unit test and the live suites can import it. */
export interface LiveCheck { program: string; name: string; file: string; key: string; run: string }
export type ProviderCheck = { live: LiveCheck; preview?: never } | { preview: true; live?: never }
export const PROVIDER_CHECKS: Readonly<Record<string, ProviderCheck>>
export function parseVersion(output: string | null | undefined): string | null
export function installedVersion(live: LiveCheck): string | null
export function verifiedVersion(live: LiveCheck): string | null
export function releaseGaps(
  released: readonly string[],
  checks: Readonly<Partial<Record<string, ProviderCheck>>>,
  installed: (live: LiveCheck) => string | null,
  verified: (live: LiveCheck) => string | null,
): string[]
export function releaseGapsNow(): string[]
export function liveRecord(key: string, version: string | null, states: readonly (string | undefined)[], date: string): Record<string, string | number> | null
