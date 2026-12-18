import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/main/desk/commands'
import type { ProactiveDeskControl } from '../../../src/main/desk/deskPiece'
import { deskWorld } from './deskWorld'

function proactive() {
  const calls: string[] = []
  const c: ProactiveDeskControl = {
    offerByThread: () => null, answer: () => null, recordPost: () => undefined, posted: () => false, nameUsers: () => false, enabled: () => true, onHoliday: () => false,
    setOffToday: (on) => { calls.push(`off:${String(on)}`) },
    pause: (ms) => { calls.push(`pause:${String(ms)}`) },
    brief: () => { calls.push('brief'); return Promise.resolve() },
    goals: () => [
      { id: 'g1', title: 'Ship 1.2', status: 'confirmed', createdAt: 1, sources: [], watching: [] },
      { id: 'g2', title: 'Fix login', status: 'inferred', createdAt: 2, sources: [], watching: [] },
    ],
  }
  return { c, calls }
}

describe('commands', () => {
  it('status lists open tasks, their sessions and the residents, and is not left open as a task', async () => {
    const w = await deskWorld()
    commands(w.parts)
    w.bridge.tasks.open('1.1', 'Fix the login page '.repeat(10))
    w.bridge.tasks.addSession('1.1', 's1')
    w.states.set('s1', { title: 'Login', status: 'waiting', since: Date.now() - 5 * 60_000 })
    expect(await w.say('', '/Status', 'task')).toBe(true)
    const post = w.slack.posts().at(-1)
    expect(post?.text).toContain('Fix the login page')
    expect(post?.text).not.toContain('Fix the login page '.repeat(5))
    expect(post?.text).toContain('Login: waiting for you, 5 min')
    expect(post?.text).toContain('Regent: idle')
    expect(post?.text).toContain('0 waiting for you.')
    expect(w.bridge.tasks.list().filter((t) => t.state === 'open').map((t) => t.thread)).toEqual(['1.1'])
  })

  it("stop interrupts the task's sessions and residents and keeps the task open", async () => {
    const w = await deskWorld()
    commands(w.parts)
    w.bridge.tasks.open('1.1', 'task')
    w.bridge.tasks.addSession('1.1', 's1')
    w.bridge.tasks.addResident('1.1', 'r1')
    expect(await w.say('1.1', 'Stop')).toBe(true)
    expect(w.interrupted).toEqual(['s1'])
    expect(w.stopped).toEqual(['r1'])
    expect(w.slack.posts().at(-1)?.text).toBe('Stopped. The task stays open; reply here to carry on.')
    expect(w.bridge.tasks.get('1.1')?.state).toBe('open')
  })

  describe('proactive commands', () => {
    it.each([
      ['off today', 'off:true'],
      ['back', 'off:false'],
      ['pause 2h', 'pause:7200000'],
      ['brief', 'brief'],
    ])('%s', async (text, call) => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: p.c })
      expect(await w.say('', text, 'task')).toBe(true)
      expect(p.calls).toEqual([call])
    })
    it.each([
      ['pause 2hr', 'pause:7200000'], ['pause 2 hours', 'pause:7200000'], ['pause 2', 'pause:120000'], ['pause 30 min', 'pause:1800000'],
      ['pause 1m', 'pause:60000'], ['pause 24h', 'pause:86400000'],
    ])('%s', async (text, call) => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: p.c })
      expect(await w.say('', text, 'task')).toBe(true)
      expect(p.calls).toEqual([call])
    })
    it.each(['pause 0', 'pause 0h', 'pause 25h', 'pause 1441m'])('%s is refused with the range and pauses nothing', async (text) => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: p.c })
      expect(await w.say('', text, 'task')).toBe(true)
      expect(p.calls).toEqual([])
      expect(w.slack.posts().at(-1)?.text).toMatch(/1 minute to 24 hours/)
    })
    it('a failing brief still finishes the thread', async () => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: { ...p.c, brief: () => Promise.reject(new Error('no slack')) } })
      await w.say('', 'brief', 'task').catch(() => false)
      expect(w.bridge.tasks.list().filter((t) => t.state === 'open')).toEqual([])
    })
    it('goal titles are escaped like any untrusted text', async () => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: { ...p.c, goals: () => [{ id: 'g', title: '<!channel> ask @bob', status: 'confirmed', createdAt: 1, sources: [], watching: [] }] } })
      await w.say('', 'goals', 'task')
      const text = w.slack.posts().at(-1)?.text
      expect(text).toContain('&lt;!channel&gt; ask a reviewer')
    })
    it.each(['[Retry job](http://evil.example)', '[here](!channel)', '[y](!subteam^S1)', '[x](@U9)'])('a goal titled %s posts no link or ping', async (title) => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: { ...p.c, nameUsers: () => true, goals: () => [{ id: 'g', title, status: 'confirmed', createdAt: 1, sources: [], watching: [] }] } })
      await w.say('', 'goals', 'task')
      const text = w.slack.posts().at(-1)?.text ?? ''
      expect(text).not.toMatch(/<http|<!channel|<!here|<!subteam|<@U9/)
      expect(text).toContain(title)
    })
    it('off today says what it holds', async () => {
      const w = await deskWorld()
      commands({ ...w.parts, proactive: proactive().c })
      await w.say('', 'off today', 'task')
      expect(w.slack.posts().at(-1)?.text).toBe('Off today: I will hold everything but urgent.')
    })
    it('goals lists titles with status', async () => {
      const w = await deskWorld()
      commands({ ...w.parts, proactive: proactive().c })
      expect(await w.say('', 'goals', 'task')).toBe(true)
      const text = w.slack.posts().at(-1)?.text
      expect(text).toContain('Ship 1.2')
      expect(text).toContain('confirmed')
      expect(text).toContain('Fix login')
      expect(text).toContain('inferred')
    })
    it.each(['off today', 'back', 'pause 2h', 'brief', 'goals'])('"%s" with proactive mode off says so', async (text) => {
      const w = await deskWorld()
      commands({ ...w.parts, proactive: null })
      expect(await w.say('', text, 'task')).toBe(true)
      expect(w.slack.posts().at(-1)?.text).toBe('Proactive mode is off.')
    })
    it.each(['off today', 'back', 'pause 2h', 'brief', 'goals'])('"%s" with a control whose mode is off says so and does nothing', async (text) => {
      const w = await deskWorld()
      const p = proactive()
      commands({ ...w.parts, proactive: { ...p.c, enabled: () => false } })
      expect(await w.say('', text, 'task')).toBe(true)
      expect(w.slack.posts().at(-1)?.text).toBe('Proactive mode is off.')
      expect(p.calls).toEqual([])
    })
  })

  it('other text is not taken', async () => {
    const w = await deskWorld()
    commands(w.parts)
    w.bridge.tasks.open('1.1', 'task')
    expect(await w.say('1.1', 'please stop by later')).toBe(false)
    expect(await w.say('', 'status of the build?', 'task')).toBe(false)
  })
})
