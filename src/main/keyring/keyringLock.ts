import { errorMessage } from '@shared/errors'
import type { ExecFn } from '../exec/run'
import { log } from '../log/logger'

const SECRET_SERVICE = 'org.freedesktop.secrets'
/** The collection new secrets go into, which is where Chromium keeps the key `safeStorage` uses. */
const DEFAULT_COLLECTION = '/org/freedesktop/secrets/aliases/default'

/**
 * Whether the login keyring is locked, asked over D-Bus, which unlike reading a secret opens no
 * password box. False when nothing says so: no `busctl`, no keyring, none made yet.
 */
export async function keyringIsLocked(exec: ExecFn): Promise<boolean> {
  try {
    const answer = await exec('busctl', ['--user', 'get-property', SECRET_SERVICE, DEFAULT_COLLECTION, 'org.freedesktop.Secret.Collection', 'Locked'], '/')
    return answer.trim() === 'b true'
  } catch (e) {
    log.debug('keyring', 'could not ask whether the keyring is locked', { error: errorMessage(e).slice(0, 120) })
    return false
  }
}

export interface KeyringLockDeps {
  /**
   * Whether a locked keyring is waited for: only by an Apiary with no display. The keyring asks for
   * its password in a box on the screen, and with no screen a request for a secret is never answered,
   * not even once the keyring is unlocked. With a screen the box works, so nothing is held back.
   */
  noDisplay: boolean
  isLocked: () => Promise<boolean>
  pollMs?: number
}

/** Holds back every request for a stored secret until the login keyring can answer it. */
export class KeyringLock {
  /** Once open it is not asked about again: Chromium holds the key from its first use. */
  private open: boolean
  private stopped = false
  private waiting: Promise<boolean> | null = null
  private wake: (() => void) | null = null

  constructor(private readonly deps: KeyringLockDeps) { this.open = !deps.noDisplay }

  async isLocked(): Promise<boolean> {
    if (this.open) return false
    if (await this.deps.isLocked()) return true
    this.open = true
    return false
  }

  /** True once the keyring can be asked for a secret; false when Apiary stopped first. */
  ready(): Promise<boolean> {
    if (this.open) return Promise.resolve(true)
    this.waiting ??= this.waitUntilOpen()
    return this.waiting
  }

  /** Lets go of everything that waits, for quit. */
  stop(): void {
    this.stopped = true
    this.wake?.()
  }

  private async waitUntilOpen(): Promise<boolean> {
    let told = false
    while (await this.isLocked()) {
      if (this.stopped) return false
      if (!told) log.warn('keyring', 'the login keyring is locked, so the stored sign-ins wait for it')
      told = true
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.deps.pollMs ?? 3000)
        this.wake = () => { clearTimeout(timer); resolve() }
      })
    }
    if (told) log.info('keyring', 'the login keyring is unlocked')
    return true
  }
}
