/** Electron's `safeStorage`, as much of it as a secret's keeper needs. */
export interface CodeCipher {
  /**
   * Settles once the keychain can be asked at all: a locked keyring on a machine with no screen is
   * waited for. Awaited before a stored secret is read, so "locked" is never taken for "cannot be
   * decrypted". False when Apiary stopped first: leave what is stored as it is.
   */
  ready(): Promise<boolean>
  /** Whether a secret can be kept now; false at once while the keyring is locked. */
  available(): Promise<boolean>
  encrypt(text: string): Promise<string>
  /** `stale` when the keychain key has rotated: the text is right, and should be encrypted again. */
  decrypt(encrypted: string): Promise<{ text: string; stale: boolean }>
}
