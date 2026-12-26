/** Types for `ci-tests.mjs`, so its unit test can import it. */
/** `shots`: its screenshots come back to whoever asked. */
export interface CiJob { name: string; needs: 'node' | 'browser' | 'desktop'; shots?: true; commands: string[][] }
export interface Selection { items: string[]; base: string }
export function planJobs(items: readonly string[]): CiJob[]
export function messageFor(selection: Selection): string
export function selectionIn(message: string): Selection
export function logTail(log: string, lines?: number): string
