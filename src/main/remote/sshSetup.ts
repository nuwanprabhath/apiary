import { errorMessage } from '@shared/errors'
import { isRecord } from '@shared/guards'
import type { ExecFn } from '../exec/run'
import { ConnectError } from './connectFailure'
import { describeSshFailure, homeDirArgs, isConnectTimeout } from './sshCommand'
import type { SshTunnel } from './sshTunnel'

/** The two ssh steps of a connect: asking where the home directory is, and waiting for the forward. */

/** ssh is still trying, or was stopped by our own limit: nothing says the machine did not answer. */
function tooSlow(host: string, elapsedMs: number, options?: ErrorOptions): ConnectError {
  const seconds = Math.max(1, Math.round(elapsedMs / 1000))
  const unit = seconds === 1 ? 'second' : 'seconds'
  return new ConnectError(
    `Apiary could not set up the SSH connection to ${host} in ${String(seconds)} ${unit}. This computer or the network may be busy; try again.`,
    'too-slow', options)
}

function sshFailed(stderr: string, host: string, options?: ErrorOptions): ConnectError {
  return new ConnectError(describeSshFailure(stderr, host), isConnectTimeout(stderr) ? 'no-answer' : 'error', options)
}

export async function homeDirectory(exec: ExecFn, host: string, sshConfig: string | undefined): Promise<string> {
  const started = Date.now()
  let out: string
  try {
    out = await exec('ssh', homeDirArgs(host, sshConfig), process.cwd())
  } catch (error) {
    // The timeout stops ssh and marks the error's cause `killed`.
    const killed = isRecord(error) && isRecord(error.cause) && error.cause.killed === true
    throw killed ? tooSlow(host, Date.now() - started, { cause: error }) : sshFailed(errorMessage(error), host, { cause: error })
  }
  const home = out.trim()
  if (home === '') throw new Error(`${host} did not say where its home directory is.`)
  return home
}

/** Until the forwarded socket is there. ssh ending ends the wait at once with its reason; past `waitMs` ssh is stopped. */
export async function waitForForward(
  tunnel: SshTunnel, host: string, socketThere: () => boolean, timing: { waitMs: number; pollMs: number },
): Promise<void> {
  let ended = false
  void tunnel.exited.then(() => { ended = true })
  const started = Date.now()
  while (Date.now() - started < timing.waitMs) {
    if (socketThere()) return
    // ssh may exit just after creating nothing: its stderr says why.
    if (ended) throw sshFailed(tunnel.stderr(), host)
    await new Promise<void>((resolve) => { setTimeout(resolve, timing.pollMs) })
  }
  await tunnel.stop()
  throw tooSlow(host, Date.now() - started)
}
