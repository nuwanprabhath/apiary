/** Codex's stand-in in a folder of the test's, with the behaviours only it has (listed in `fake.mjs`). */
import { join } from 'node:path'
import type { Behaviour, InstalledFake } from '../../conformance/kit'
import { installFake } from '../installFake'

export interface CodexBehaviour extends Behaviour {
  signIn?: 'chatgpt' | 'apiKey' | 'none'
  /** How many requests after the handshake it is too busy to take. */
  overloaded?: number
  refusesUntrusted?: boolean
  asksUnknown?: boolean
  heldElsewhere?: boolean
}

export type InstalledCodex = Omit<InstalledFake, 'behave'> & { behave(change: CodexBehaviour): void }

export const installCodex = (dir: string): InstalledCodex => installFake(dir, 'codex', join(import.meta.dirname, 'fake.mjs'))
