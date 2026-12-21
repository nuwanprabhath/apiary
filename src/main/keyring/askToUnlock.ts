import type { UnlockResult } from './unlockKeyring'

const TRIES = 3

export interface AskToUnlockDeps {
  /** Someone is at a terminal to answer. */
  interactive: boolean
  isLocked: () => Promise<boolean>
  /** Reads a line that is not shown as it is typed; null when they gave up (Ctrl+C, Ctrl+D). */
  readSecret: (prompt: string) => Promise<string | null>
  unlock: (password: string) => Promise<UnlockResult>
  out: (text: string) => void
}

const LATER = 'Claude and Slack sign-ins wait until it is unlocked: sign in at this machine\'s desktop, or run `apiary --background` in a terminal again.\n'

/**
 * For a command run in a terminal (`apiary --background`, `apiary --update`): when the login keyring
 * is locked, asks for its password and unlocks it. The password goes to the keyring and nowhere else.
 * Whatever the answer, the command carries on: an Apiary with a locked keyring waits for it (`KeyringLock`).
 */
export async function askToUnlock(deps: AskToUnlockDeps): Promise<void> {
  if (!deps.interactive || !(await deps.isLocked())) return
  deps.out('Your login keyring is locked. Apiary keeps your Claude and Slack sign-ins in it.\n')
  for (let tries = 0; tries < TRIES; tries++) {
    const password = await deps.readSecret('Ubuntu login password (Enter to skip): ')
    if (password === null || password === '') break
    const result = await deps.unlock(password)
    if (result === 'unlocked') {
      deps.out('Keyring unlocked.\n')
      return
    }
    if (result === 'unreachable') {
      deps.out('Could not reach the keyring to unlock it.\n')
      break
    }
    deps.out('That password did not unlock it.\n')
  }
  deps.out(LATER)
}
