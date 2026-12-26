export interface CheckResult { status: number | null; output: string; timedOut: boolean }
export function runCheck(command: string, args: readonly string[], options: { cwd: string; live?: boolean; limitMs?: number; show?: (chunk: string) => void }): Promise<CheckResult>
export function auditFailure(result: Pick<CheckResult, 'output' | 'timedOut'>): string
