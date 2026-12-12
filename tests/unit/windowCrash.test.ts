import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'node:events'
import { reloadOnCrash, CRASH_RELOAD_WINDOW_MS } from '../../src/main/windows/rendererCrash'

function setup() {
  const wc = new EventEmitter()
  let clock = 1000
  const reloads: number[] = []
  const logs: string[] = []
  reloadOnCrash(wc, { reload: () => reloads.push(clock), now: () => clock, log: (m) => logs.push(m) })
  return { wc, reloads, logs, advance: (ms: number) => { clock += ms } }
}
const gone = (reason: string): [unknown, { reason: string; exitCode: number }] => [{}, { reason, exitCode: 9 }]

describe('reloadOnCrash', () => {
  it('reloads a crashed window and logs the reason', () => {
    const s = setup()
    s.wc.emit('render-process-gone', ...gone('crashed'))
    expect(s.reloads).toHaveLength(1)
    expect(s.logs).toHaveLength(1)
  })

  it('never reloads on clean-exit', () => {
    const s = setup()
    s.wc.emit('render-process-gone', ...gone('clean-exit'))
    expect(s.reloads).toHaveLength(0)
  })

  it('a second crash within 60 s only logs; after it, reloads again', () => {
    const s = setup()
    s.wc.emit('render-process-gone', ...gone('oom'))
    s.advance(CRASH_RELOAD_WINDOW_MS - 1)
    s.wc.emit('render-process-gone', ...gone('oom'))
    expect(s.reloads).toHaveLength(1)
    expect(s.logs).toHaveLength(2)
    s.advance(2)
    s.wc.emit('render-process-gone', ...gone('oom'))
    expect(s.reloads).toHaveLength(2)
  })
})
