/** Types for `claude-compat.mjs`, so its unit test can import it. */
export const VERIFIED_FILE: string
export function parseVersion(output: string | null | undefined): string | null
export function compatGap(installed: string | null, verified: string | null): string[]
export function compatGapNow(): string[]
