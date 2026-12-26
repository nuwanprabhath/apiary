import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The dependency rules of src/main are one per row of `MAIN_EDGES`, so a folder without a row has
 * no rule and may import anything.
 */

interface Rule { name: string; from: { path?: string } }

const MAIN = join(__dirname, '../../../src/main')
const { forbidden } = createRequire(__filename)('../../../config/lint/.dependency-cruiser.cjs') as { forbidden: Rule[] }

const rows = forbidden.filter((rule) => rule.name === 'main-domain-edges')
  .map((rule) => /^\^src\/main\/([^/]+)\/$/.exec(rule.from.path ?? '')?.[1] ?? '')

/** The folders holding code: an empty one left by a branch switch has nothing to import with. */
const folders = readdirSync(MAIN, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && readdirSync(join(MAIN, entry.name), { recursive: true }).some((file) => String(file).endsWith('.ts')))
  .map((entry) => entry.name)

describe('the folders of src/main and their dependency rules', () => {
  it('every folder has a row in MAIN_EDGES (config/lint/.dependency-cruiser.cjs): add one, with what it may import', () => {
    expect(folders.filter((folder) => !rows.includes(folder))).toEqual([])
  })

  it('every row is of a folder that exists', () => {
    expect(rows.filter((row) => !folders.includes(row))).toEqual([])
  })
})
