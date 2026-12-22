/** Types for `release-artifacts.mjs`, so its unit test can import it. */
export interface CiRun { path: string; event: string; head_sha: string; head_branch: string; status: string; conclusion: string | null; head_repository: { full_name: string } | null }
export function isReleasable(run: CiRun, sha: string, repository: string): boolean
export function hasInstallers(artifacts: { name: string; expired: boolean }[]): boolean
export function problems(files: Map<string, Buffer>, version: string): string[]
export function findRun(sha: string): number | null
