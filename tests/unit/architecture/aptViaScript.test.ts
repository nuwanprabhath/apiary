import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Prevents: a workflow that fails before any test runs because the runner's Microsoft apt repository
 * answered 403 (CI on main and a nightly, 2026-12). `scripts/apt-install.sh` drops that repository's
 * lists before `apt-get update`; every workflow installs packages through it.
 */
const ROOT = join(__dirname, '../../..')
const workflows = readdirSync(join(ROOT, '.github/workflows')).map((f) => join('.github/workflows', f))

describe('workflows install Ubuntu packages only through scripts/apt-install.sh', () => {
  it.each(workflows)('%s runs no apt-get of its own', (file) => {
    expect(readFileSync(join(ROOT, file), 'utf8'), 'use `bash scripts/apt-install.sh <packages>`').not.toMatch(/\bapt(-get)?\s+(update|install)\b/)
  })
})
