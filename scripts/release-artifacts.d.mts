/** Types for `release-artifacts.mjs`, so its unit test can import it. */
import type { Job } from './mac-share.mjs'

export interface CiRun { path: string; event: string; head_sha: string; head_branch: string; status: string; conclusion: string | null; head_repository: { full_name: string } | null }
export function isReleasable(run: CiRun, sha: string, repository: string): boolean
export function hasInstallers(artifacts: { name: string; expired: boolean }[], system: 'linux' | 'macos'): boolean
export type MacVerdict = { state: 'passed'; run: number } | { state: 'failed'; runs: number[] } | { state: 'waiting' }
export function macVerdict(runs: { id: number; status: string; jobs: Job[] }[]): MacVerdict
export function macState(sha: string, branch: string, repository?: string): MacVerdict
export function problems(files: Map<string, Buffer>, version: string): string[]
export function findRuns(sha: string): { linux: number; macos: number } | null
