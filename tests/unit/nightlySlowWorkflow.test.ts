import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { must } from '../fixtures/must'

/** The nightly slow run: every part of the suites runs, and the one issue speaks for all of them. */
const workflow = readFileSync(join(__dirname, '../../.github/workflows/nightly-slow.yml'), 'utf8')
const parts = [...workflow.matchAll(/- \{ part: ([\w-]+), suite: (\w+), args: (.*) \}/g)].map(([, part, suite, args]) => ({ part, suite, args: must(args, 'args') }))

describe('the nightly slow workflow', () => {
  it('runs every shard of the component suite, and the integration suite', () => {
    const shards = parts.filter((p) => p.suite === 'component').map((p) => /--shard=(\d+\/\d+)/.exec(p.args)?.[1])
    expect(shards.length).toBeGreaterThan(1)
    expect(shards).toEqual(shards.map((_, i) => `${String(i + 1)}/${String(shards.length)}`))
    expect(parts.filter((p) => p.suite === 'integration')).toHaveLength(1)
  })

  it('reports on every part, so one that wrote nothing is named and never read as clean', () => {
    const reported = /for \(const part of (\[[^\]]+\])\)/.exec(workflow)?.[1]
    expect(JSON.parse(must(reported, 'the parts reported on'))).toEqual(parts.map((p) => p.part))
  })
})
