/** Types for `release-artifacts.mjs`, so its unit test can import it. */
import type { Job } from './mac-share.mjs'

export interface CiRun { path: string; event: string; head_sha: string; head_branch: string; status: string; conclusion: string | null; head_repository: { full_name: string } | null }
export function isReleasable(run: CiRun, sha: string, repository: string): boolean
export function hasInstallers(artifacts: { name: string; expired: boolean }[], system: 'linux' | 'macos'): boolean
export type MacVerdict = { state: 'passed'; run: number } | { state: 'failed'; runs: number[]; onMac: boolean } | { state: 'waiting' }
export function macVerdict(runs: { id: number; status: string; jobs: Job[] }[]): MacVerdict
export function macState(sha: string, branch: string, repository?: string): MacVerdict
export function problems(files: Map<string, Buffer>, version: string): string[]
export function findRuns(sha: string): { linux: number; macos: number | null } | null
export const LOCAL_CONTEXT: string
export function recordText(feed: string): string
export function draftTag(sha: string): string
export function recordedFeed(statuses: { context: string; state: string; description: string | null; creator: { login: string } | null }[], owner: string): string | null
export function fetchDraft(sha: string, dir: string, repository: string, feed?: string | null): void
export function repositoryName(): string
export function localRecord(sha: string, repository: string): string | null
export function drafts(repository: string): { id: number; tag_name: string }[]
export function findDraft(sha: string, repository: string): { id: number; assets: { id: number; name: string }[] } | null
