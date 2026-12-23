/** Types for `nightly-retry.mjs`, so its unit test can import it. */
export interface Job { name: string; conclusion: string | null; runner_id?: number | null; steps?: unknown[] }
export function onlyLackedRunner(jobs: Job[]): boolean
export function retry(run: { jobs: () => Job[]; rerun: () => void; sleep: (ms: number) => Promise<void> }): Promise<boolean>
