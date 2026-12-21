import { safeStorage } from 'electron'
import type { CodeCipher } from '../fs/codeCipher'

/** With no screen, a keyring that must ask something else first (a new one's password, say) never answers either. Its desktop portal alone can take 25 s to give up. */
const NO_ANSWER_MS = 60_000

const orFalse = (answer: Promise<boolean>, afterMs: number): Promise<boolean> => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { resolve(false) }, afterMs)
  answer.then(resolve, reject).finally(() => { clearTimeout(timer) })
})

/**
 * Electron's `safeStorage` (the OS keychain) as a `CodeCipher`; `available()` is false on a Linux
 * session with no keyring. `lock` is asked first, always: with the keyring locked and no screen,
 * a call into `safeStorage` never settles.
 */
export function safeStorageCipher(lock: { isLocked(): Promise<boolean>; ready(): Promise<boolean> }, noDisplay: boolean): CodeCipher {
  const answers = (): Promise<boolean> => (noDisplay ? orFalse(safeStorage.isAsyncEncryptionAvailable(), NO_ANSWER_MS) : safeStorage.isAsyncEncryptionAvailable())
  return {
    ready: () => lock.ready(),
    available: async () => !(await lock.isLocked()) && answers(),
    encrypt: async (text) => (await safeStorage.encryptStringAsync(text)).toString('base64'),
    decrypt: async (encrypted) => {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))
      return { text: result, stale: shouldReEncrypt }
    },
  }
}
