/** Types for `mac-share.mjs`, so its unit test can import it. */
export interface Step { name: string; status: string; conclusion: string | null }
export interface Job { name: string; status: string; conclusion: string | null; started_at?: string | null; steps?: Step[] }
export type Part = 'installers' | 'e2e'
export const PART_STEPS: Record<Part, string>
export function macJob(jobs: Job[]): Job | null
export function gotMac(job: Job | null): boolean
export function didPart(job: Job | null, part: Part): boolean
export function claim(mine: Job | null, other: Job | null, slot: 'a' | 'b'): Part | 'none'
export function rest(other: Job | null): 'e2e' | 'none'
export function isSpare(mine: Job | null, other: Job | null): boolean
