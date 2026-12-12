import { describe, expect, it } from 'vitest'
import { ActionLog } from '../../../src/main/proactive/actionLog'
import { ProactiveStore } from '../../../src/main/proactive/proactiveStore'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const DAY = 86_400_000
const subject = { type: 'job' as const, project: 'g/p', id: 1 }
function store(): ProactiveStore {
  const dir = mkdtempSync(join(tmpdir(), 'actionlog-'))
  return new ProactiveStore({ main: join(dir, 'p.json'), actions: join(dir, 'a.json') })
}

describe('ActionLog', () => {
  it('records nothing while not allowed', () => {
    const s = store()
    new ActionLog(s, () => 1, () => false).add({ kind: 'jobRetried', subject })
    expect(s.readActions().events).toEqual([])
  })
  it('add stamps id and time; label changes only the label', () => {
    const s = store()
    const log = new ActionLog(s, () => 5, () => true)
    log.add({ kind: 'jobRetried', subject })
    const before = s.readActions().events.at(0)
    expect(before?.at).toBe(5)
    log.label(before?.id ?? '', 'timeout')
    expect(s.readActions().events.at(0)).toEqual({ ...before, label: 'timeout' })
  })
  it('recent filters by time', () => {
    const s = store()
    let t = 0
    const log = new ActionLog(s, () => t, () => true)
    log.add({ kind: 'jobRetried', subject })
    t = 40 * DAY
    log.add({ kind: 'jobRetried', subject })
    expect(log.recent(30)).toHaveLength(1)
  })
})
