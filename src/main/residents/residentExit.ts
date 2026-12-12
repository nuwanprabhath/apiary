import type { DeathCause } from '../exec/processIsolation'
import type { PipedLoginShell } from '../exec/spawnLoginShell'

/** Why a resident's claude ended, for its chat: a failed start, a kill from outside, its last stderr line, or its exit code. */
export function exitReason({ code, signal, error, cause }: Awaited<PipedLoginShell['exited']>, stderr: string): string {
  const last = stderr.trim().split('\n').at(-1)?.slice(0, 200) ?? ''
  return error?.message ?? killReason(cause) ?? (last !== '' ? last : `exit ${String(code ?? signal)}`)
}

/** Why a resident's claude stopped, when the system killed it rather than it failing on its own. */
function killReason(cause: DeathCause | null | undefined): string | null {
  if (cause === 'memory') return 'the system killed it to free memory'
  if (cause === 'outside') return 'it was killed from outside Apiary (SIGKILL)'
  return null
}
