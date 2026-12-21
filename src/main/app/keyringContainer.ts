import { join } from 'node:path'
import { NO_DISPLAY_SWITCH } from '@shared/launchFlags'
import { createExec } from '../exec/run'
import type { CodeCipher } from '../remote/savedPairingCodes'
import { askToUnlock } from '../keyring/askToUnlock'
import { KeyringLock, keyringIsLocked } from '../keyring/keyringLock'
import { readSecret } from '../keyring/readSecret'
import { unlockKeyring } from '../keyring/unlockKeyring'
import { safeStorageCipher } from '../remote/safeStorageCipher'

const isLocked = (): Promise<boolean> => keyringIsLocked(createExec({ timeoutMs: 5000, scope: 'keyring' }))

/** The one `KeyringLock` and the cipher over it, which every keeper of a stored secret is given. */
export function createKeyring(): { lock: KeyringLock; cipher: CodeCipher } {
  const noDisplay = process.platform === 'linux' && process.argv.includes(NO_DISPLAY_SWITCH)
  const lock = new KeyringLock({ noDisplay, isLocked })
  return { lock, cipher: safeStorageCipher(lock, noDisplay) }
}

/** `askToUnlock` on this process's terminal and the user's own GNOME keyring; nothing off Linux or with no terminal. */
export function askForKeyring(): Promise<void> {
  const out = (text: string): void => { process.stdout.write(text) }
  const runtimeDir = process.env.XDG_RUNTIME_DIR ?? `/run/user/${String(process.getuid?.() ?? 0)}`
  return askToUnlock({
    interactive: process.platform === 'linux' && process.stdin.isTTY && process.stdout.isTTY,
    isLocked,
    readSecret: (prompt) => readSecret(prompt, process.stdin, out),
    unlock: (password) => unlockKeyring(join(runtimeDir, 'keyring', 'control'), password),
    out,
  })
}
