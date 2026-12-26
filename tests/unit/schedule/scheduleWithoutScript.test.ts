import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createSchedules } from '../../../src/main/app/scheduleContainer'

/** Schedules over a userData where `bin` is a file, so the script cannot be written, as on a full disk. */
function world() {
  const userData = mkdtempSync(join(tmpdir(), 'apiary-noscript-'))
  writeFileSync(join(userData, 'bin'), 'in the way')
  const stub = {} as never
  const parts = createSchedules({
    paths: { userData, scheduledMessagesFile: join(userData, 'scheduled-messages.json'), configRoot: userData },
    os: { homeDir: userData },
    store: stub, accounts: stub, chat: stub, service: stub, model: undefined, isRestricted: () => false,
  })
  return { userData, ...parts }
}

describe('a schedule script that cannot be written', () => {
  it('does not stop startup, and schedules then send only while Apiary is open', async () => {
    const { jobs, service } = world()
    expect(() => { jobs.install(process.pid) }).not.toThrow()
    await service.start()
    expect(service.state().osJobs).toBe(false)
    service.dispose()
  })

  it('still records that Apiary is open, so a job left by an earlier run sends nothing', () => {
    const { userData, jobs } = world()
    jobs.install(4242)
    expect(readFileSync(join(userData, 'apiary.pid'), 'utf8')).toBe('4242\n')
  })
})
