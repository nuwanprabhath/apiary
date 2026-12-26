/**
 * Removing and moving where Apiary cannot tell what runs: the real services, on a computer without `ps`, with one that
 * fails, and with one that answers.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import type { Services } from '../../../src/main/app/servicesContainer'
import { journalPurgeTarget } from '../../../src/main/privacy/retentionSweeper'
import { buildServices } from '../../fixtures/buildService'
import { makeSession } from '../../fixtures/makeSession'
import { must } from '../../fixtures/must'

const ID = asSessionId('33333333-3333-4333-8333-333333333333')
const NO_PS = 'This computer has no "ps" command, so Apiary cannot check whether Claude has this conversation open outside Apiary.'
const FAILED = 'Apiary could not check just now whether Claude has this conversation open outside Apiary.'

let home: string
let elsewhere: string
let built: Services

/** The only `ps` there is; null for none. */
function onlyPs(script: string | null): void {
  const bin = mkdtempSync(join(home, 'bin-'))
  if (script !== null) writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  vi.stubEnv('PATH', bin)
}

beforeEach(async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-cannot-tell-')))
  const projects = join(home, '.claude', 'projects')
  const work = join(home, 'work')
  elsewhere = join(home, 'elsewhere')
  for (const dir of [projects, work, elsewhere]) mkdirSync(dir, { recursive: true })
  built = buildServices({ configRoot: join(home, '.claude'), dbPath: join(home, 'apiary.db') })
  makeSession(projects, '-w', { sessionId: ID, cwd: work, title: 'Mine' })
  makeSession(projects, '-e', { sessionId: '44444444-4444-4444-8444-444444444444', cwd: elsewhere, title: 'Another' })
  await built.service.refresh()
  await built.service.importSessions([ID], [])
})

afterEach(async () => {
  await built.service.dispose()
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
})

const row = () => must(built.store.getSession(ID), 'the session')

describe('where Apiary cannot tell what runs', () => {
  it.each([['there is no ps', null, NO_PS], ['ps fails', 'exit 1', FAILED]])('asks before it removes or moves when %s, and does it for the person who says so', async (_why, script, notChecked) => {
    onlyPs(script)
    const { filePath } = row()
    expect(await built.service.moveSession(ID, elsewhere)).toEqual({ notChecked })
    expect(await built.service.removeSession(ID)).toEqual({ notChecked })
    expect([row().archived, row().filePath]).toEqual([false, filePath])

    expect(await built.service.moveSession(ID, elsewhere, true)).toBeNull()
    expect([existsSync(filePath), existsSync(row().filePath)]).toEqual([false, true])
    expect(await built.service.removeSession(ID, true)).toBeNull()
    expect(row().archived).toBe(true)
  }, 30_000)

  it('refuses a session that is known to run, whatever the person says', async () => {
    onlyPs(`echo "4242 1 00:10 claude --resume ${ID}"`)
    await expect(built.service.removeSession(ID, true)).rejects.toThrow('Claude is still running this conversation outside Apiary')
    await expect(built.service.moveSession(ID, elsewhere, true)).rejects.toThrow('still running')
    expect(row().archived).toBe(false)
  }, 30_000)

  it.each([
    [null, `${NO_PS} Install it (often in a package named "procps"), then try again.`],
    ['exit 1', `${FAILED} Try again in a moment.`],
  ])('keeps what nobody is there to confirm, and names the cause (ps: %s)', async (script, why) => {
    onlyPs(script)
    const dir = join(home, 'journals')
    mkdirSync(join(dir, 'antigravity', '-w'), { recursive: true })
    writeFileSync(join(dir, 'antigravity', '-w', `${ID}.jsonl`), '{"type":"user"}\n')
    const trim = vi.fn(async () => true)
    await expect(journalPurgeTarget({ dir, inUse: (id, end) => built.service.chat.inUse(id, end), isLoading: () => false, trim }, async () => {}).run()).rejects.toThrow(`1 chat was not erased. ${why}`)
    expect(trim).not.toHaveBeenCalled()
  }, 30_000)
})
