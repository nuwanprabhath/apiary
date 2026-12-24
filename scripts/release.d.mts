/** Types for `release.mjs`, so its unit test can import it. */
export function versionsToAnnotate(changelog: string, releasedTags: string[]): { version: string; shippedIn: string }[]
export function tagsWithoutRelease(tags: string[], releaseTags: string[]): string[]
export function isTransientDownloadFailure(log: string): boolean
export function missingAssets(names: string[]): string[]
export function changelogHeadings(text: string): { version: string; annotated: boolean }[]
export function awaitRun<T>(list: () => T[], wait: () => Promise<void>, tries: number): Promise<T | null>
export function waitForCi(sha: string, list: () => { databaseId: number; status: string; conclusion: string }[], watch: (id: number) => void, wait?: () => Promise<void>): Promise<string | null>
export function outstanding(o: { issues: { number: number; title: string }[]; prs: { number: number; title: string }[]; due: string[]; compat?: string[] }): string[]
export function push(refs: string[], run?: (cmd: string, args: string[], opts: { stdio: 'inherit' }) => { status: number | null }): string | null
export function neverReachedTests(run: { conclusion: string; jobs: { conclusion: string; steps: { name: string; conclusion: string }[] }[] }, log: string): boolean
export function rerunLimit(jobs: { conclusion: string; steps: unknown[] }[]): number
export function macNext(github: { state: 'passed' | 'failed' | 'waiting'; onMac?: boolean }, here: 'working' | 'passed' | 'failed' | null): 'done' | 'stop' | 'ask again' | 'wait'
