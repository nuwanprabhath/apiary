import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ignoreErrors } from '@shared/ignoreErrors'
import type { InstallOutcome } from '@shared/domain/update'
import { log } from '../log/logger'
import { launchHelper } from '../exec/runWithInput'
import { readTextFile, writeFileForProgram } from '../fs/textFile'
import { writeExecutableText } from '../fs/atomicWrite'
import { HELPER_GO_FILE, HELPER_STATUS_FILE, macInstallScript, sudoWithStdin, type MacScriptInput } from './installCommands'

/** The copy is hundreds of MB, and took over 30 s on a busy Mac. */
const COPY_TIMEOUT_MS = 10 * 60_000
const HELPER_POLL_MS = 200

/** `go` lets the helper swap the new version in once Apiary has quit; without it nothing is replaced. */
export type CopyOutcome = { ok: true; go: () => void } | Extract<InstallOutcome, { ok: false }>

/**
 * Starts the macOS install helper (under sudo with `password` on its stdin) and resolves once it has
 * copied the new version beside the running one, or could not. On any failure the helper is called
 * off by removing its folder: nothing was replaced, and it removes its own copy.
 */
export async function copyWithMacHelper(
  input: MacScriptInput, password: string | null, timeoutMs: number = COPY_TIMEOUT_MS,
): Promise<CopyOutcome> {
  // mkdtemp makes it 0700, so no other user can plant a status, a go or a script in it.
  const dir = await mkdtemp(join(tmpdir(), 'apiary-install-'))
  const script = join(dir, 'install.sh')
  writeExecutableText(script, macInstallScript(input))
  const cmd = password === null ? { file: '/bin/sh', args: [script] } : sudoWithStdin(['/bin/sh', script])
  let exited = false
  void launchHelper(cmd.file, cmd.args, password === null ? null : `${password}\n`, 'update').then(() => { exited = true })
  log.info('update', 'install helper started; it copies the new version while Apiary runs', { bundle: input.bundle, withPassword: password !== null })

  const said = await helperStatus(dir, () => exited, timeoutMs)
  if (said === 'ready') {
    log.info('update', 'the new version is copied; it is swapped in once Apiary has quit')
    return { ok: true, go: () => { writeFileForProgram(join(dir, HELPER_GO_FILE), '') } }
  }
  await rm(dir, { recursive: true, force: true })
  log.warn('update', 'the new version could not be copied', { message: said })
  return { ok: false, reason: 'install', message: said }
}

/** `ready`, or why the helper will never say so. */
async function helperStatus(dir: string, exited: () => boolean, timeoutMs: number): Promise<string> {
  const until = Date.now() + timeoutMs
  for (;;) {
    // Asked before the file is read: a helper that wrote its status and exited is not one that said nothing.
    const gone = exited()
    const text = ignoreErrors(() => readTextFile(join(dir, HELPER_STATUS_FILE)), 'not there until the helper is done copying')?.trim()
    if (text === 'ready' && !gone) return text
    if (text?.startsWith('failed ') === true) return text.slice('failed '.length)
    if (gone) return 'The install helper stopped before the new version was copied.'
    if (Date.now() >= until) return 'Copying the new version took too long, so it was not installed.'
    await new Promise((resolve) => { setTimeout(resolve, HELPER_POLL_MS) })
  }
}
