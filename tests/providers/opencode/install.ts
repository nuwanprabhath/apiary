/** OpenCode's stand-in in a folder of the test's, with the behaviours only it has (listed in `fake.mjs`). */
import { join } from 'node:path'
import type { Behaviour, InstalledFake } from '../../conformance/kit'
import { installFake } from '../installFake'

export interface OpenCodeBehaviour extends Behaviour {
  signIn?: 'credential' | 'none'
  asksUnknown?: boolean
  retries?: boolean
  subagent?: boolean
  errorName?: string
  compactionFails?: boolean
}

export type InstalledOpenCode = Omit<InstalledFake, 'behave'> & { behave(change: OpenCodeBehaviour): void }

export const installOpenCode = (dir: string): InstalledOpenCode => installFake(dir, 'opencode', join(import.meta.dirname, 'fake.mjs'))
