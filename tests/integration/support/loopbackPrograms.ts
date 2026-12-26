import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ProviderId } from '@shared/domain/ids'
import { FAKE_PROVIDER_SETTINGS } from '../../fixtures/fakeProviders'

const FAKE_AGY = resolve(__dirname, '../../fixtures/fake-agy.mjs')

export interface LoopbackPrograms {
  /** The `providers` setting: every program is one of this world's fakes, or one that does not exist. */
  settings: typeof FAKE_PROVIDER_SETTINGS
  /** Uninstalls a provider's program from the machine this world is. */
  remove(provider: ProviderId): void
  /** Throws when the fake `agy` was sent something the real one refuses. */
  assertNoComplaints(): void
}

/**
 * `agy` as a program in this world's home, so a clause can uninstall it: a wrapper round the strict
 * fake, which keeps what it refuses in `agy-state/complaints`. A dot folder, so the folder browser,
 * which starts in this home, does not list it.
 */
export function installPrograms(home: string): LoopbackPrograms {
  const dir = join(home, '.programs')
  const state = join(dir, 'agy-state')
  mkdirSync(state, { recursive: true })
  const agy = join(dir, 'agy')
  writeFileSync(agy, `#!/bin/sh\nFAKE_AGY_STATE="${state}" exec "${process.execPath}" "${FAKE_AGY}" "$@"\n`)
  chmodSync(agy, 0o755)
  return {
    settings: { ...FAKE_PROVIDER_SETTINGS, antigravity: { ...FAKE_PROVIDER_SETTINGS.antigravity, binary: agy } },
    remove: (provider) => {
      if (provider !== 'antigravity') throw new Error(`No clause uninstalls ${provider}`)
      rmSync(agy)
    },
    assertNoComplaints: () => {
      const file = join(state, 'complaints')
      const complaints = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
      if (complaints !== '') throw new Error(`agy was sent what the real one would refuse:\n${complaints}`)
    },
  }
}
