/** Text kept for an agent this build does not know, as a newer Apiary may have left it. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { erase } from '../../conformance/acts'
import { inWorld } from '../../conformance/world'

it('a chat of an agent this build does not know is reported as still there, not as erased', async () => {
  await inWorld([], async (world) => {
    const file = join(world.home, 'userData', 'journals', 'newagent', '-w', '55555555-5555-4555-8555-555555555555.jsonl')
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'a wombat' } })}\n`)

    const { failed } = await erase(world)

    expect(failed).toEqual([{ item: 'providerJournals', reason: expect.stringContaining('"newagent"') as string }])
    expect(readFileSync(file, 'utf8')).toContain('wombat')
  })
})
