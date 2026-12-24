/** Types for `mac-local.mjs`, so the release pipeline's test can import it. */
export const CHECKS: [name: string, command: string][]
export function cleanEnv(env: Record<string, string | undefined>): Record<string, string>
export function uploadDraft(sha: string, dir: string, repository?: string): Promise<void>
export function deleteDrafts(repository?: string): void
export function heldHere(sha: string, repository?: string): boolean
