import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, walk } from './allowlist'

/**
 * Prevents: a new way to start `claude` that puts a model id on its command line unchecked. Ids cross
 * IPC as almost any text, because other agents' look like `vendor/model`; `claudeModelArg` is the
 * last look, whatever let the id in. `tests/unit/providers/modelIds.test.ts` tries each builder.
 */
const FLAG = /(['"` ])--model\b/
/** Other agents' own programs, which are never handed to a shell as text. */
const OTHER_AGENTS = /^src\/main\/providers\/(?!claude\/)[^/]+\//

/** The lines that give `--model` a value that `claudeModelArg` did not check; the job script's comes from its vars file. */
const unchecked = (source: string): string[] => source.split('\n')
  .filter((line) => FLAG.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line))
  .filter((line) => !line.includes('claudeModelArg(') && !(line.includes('"$MODEL"') && /MODEL=\$\{.*claudeModelArg\(/.test(source)))

describe('every --model given to claude', () => {
  it('goes through claudeModelArg', () => {
    const files = walk(['src/main'], ['.ts'], (rel) => OTHER_AGENTS.test(rel))
    const read = files.map((rel) => ({ rel, source: readFileSync(join(ROOT, rel), 'utf8') }))
    expect(read.filter(({ source }) => source.includes('claudeModelArg(')).length).toBeGreaterThanOrEqual(4)
    expect(read.flatMap(({ rel, source }) => unchecked(source).map((line) => `${rel}: ${line.trim()}`)), 'wrap the value in claudeModelArg').toEqual([])
  })

  it('fires on one that does not', () => {
    expect(unchecked("const flags = ['--model', launch.model]")).toHaveLength(1)
    expect(unchecked("const flags = ['--model', claudeModelArg(launch.model)]")).toEqual([])
    expect(unchecked('set -- --resume "$SID" --model "$MODEL"')).toHaveLength(1)
  })
})
