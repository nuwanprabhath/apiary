/** What `agy` is given: read from inside the `fake-agy` processes the app really started. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorld, newChat, waitStatus, type Run, type World } from './world'

/** What a person running Apiary from a Claude Code shell, or with a key exported, has set. */
const CLAUDE_VALUES = {
  ANTHROPIC_API_KEY: 'sk-test-not-a-key',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
  CLAUDE_CONFIG_DIR: '/nowhere/claude',
  CLAUDE_CODE_OAUTH_TOKEN: 'test-token',
  CLAUDECODE: '1',
}

/** The parent's other value arrived, so an empty list means removed, not never passed. */
const CLEAN = { mark: 'kept', claude: [] }

let world: World

beforeEach(() => {
  world = createWorld()
  for (const [name, value] of Object.entries(CLAUDE_VALUES)) vi.stubEnv(name, value)
  vi.stubEnv('APIARY_AGY_MARK', 'kept')
})
afterEach(async () => { await world.dispose() })

/** What the process started with these arguments received. */
async function givenTo(args: string): Promise<{ mark: string | undefined; claude: string[] }> {
  const find = (): Run | undefined => world.runs().find((r) => r.argv.join(' ') === args)
  await expect.poll(find, { timeout: 15_000 }).toBeDefined()
  const env = find()?.env ?? {}
  return { mark: env.APIARY_AGY_MARK, claude: Object.keys(env).filter((name) => /^(CLAUDE|ANTHROPIC)/.test(name)) }
}

describe('no Claude value reaches the agy process', () => {
  it('from a chat', async () => {
    await waitStatus(world, await newChat(world), 'idle')
    expect(await givenTo('acp')).toEqual(CLEAN)
  })

  it('from a terminal', async () => {
    await world.c.service.newSessionInFolder(world.work, { provider: 'antigravity', surface: 'terminal' })
    expect(await givenTo('')).toEqual(CLEAN)
  })

  it('from the usage check', async () => {
    await world.c.service.providers.get('antigravity').usage?.()
    expect(await givenTo('usage --json')).toEqual(CLEAN)
  })
})
