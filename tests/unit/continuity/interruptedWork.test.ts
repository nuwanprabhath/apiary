import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { BackgroundTask } from '@shared/backgroundTasks'
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from '@shared/text'
import {
  classifyChat, classifyResident, classifyTerminal, decideStart,
  type InterruptedEntry, type StartInput, type StoppedJob,
} from '../../../src/main/continuity/interruptedWork'
import { claudeJobsOnly } from '../../../src/main/claude/claudeJobs'
import { resumeNote } from '../../../src/main/continuity/resumeNote'
import { agentTime } from '@shared/time'

const NOW = 1_800_000_000_000
const QUIET = NOW - 60_000
const PROMPT = ['Bash command', '  rm -rf build', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' esc to cancel'].join('\n')
/** As `agy` drew it, recorded. */
const AGY_PERMISSION = /^=== \S*permission\b.*\n([\s\S]*?)(?=^=== |$(?![\s\S]))/m
  .exec(readFileSync(new URL('../../fixtures/agy/terminal-idle-working-permission.txt', import.meta.url), 'utf8'))?.[1] ?? ''
const task = (over: Partial<BackgroundTask> = {}): BackgroundTask => ({
  taskId: 't1', description: 'npm run build', kind: 'shell', command: 'npm run build -- --watch', startedAtMs: null, ...over,
})
const none = async (): Promise<BackgroundTask[]> => []
const noJobs = async (): Promise<StoppedJob[]> => []
const JOB: StoppedJob = { id: 'bd3e8adc', schedule: 'Every hour at :17', prompt: 'Relay check >>> now' }

const entry = (over: Partial<InterruptedEntry> = {}): InterruptedEntry => ({
  id: 's1', kind: 'terminal', residentId: null, midTurn: true, tasks: [], question: null, jobs: [], ...over,
})

function start(over: Partial<StartInput> = {}): StartInput {
  return {
    log: { takenAt: NOW - 60_000, entries: [entry(), entry({ id: 's2', kind: 'chat', midTurn: false, question: 'May I?' })] },
    reason: { reason: 'update', from: '1.117.5', to: '1.118.0', at: NOW - 60_000 },
    crashed: false, now: NOW,
    settings: { resumeInterrupted: true, resumeAfterCrash: false },
    stillThere: () => true,
    ...over,
  }
}

describe('interrupted work', () => {
  it('an idle session with nothing pending is not logged', async () => {
    expect(await classifyTerminal({ id: 's1', screen: '> ', lastOutputAt: QUIET, now: NOW, alive: true, tasks: none, jobs: noJobs })).toBeNull()
    expect(classifyChat({ sessionId: 's1' as never, status: 'idle', permissions: [], backgroundTasks: [] }, [])).toBeNull()
    expect(classifyResident({ residentId: 'r1', busy: false, backgroundTasks: [], permissions: [] })).toBeNull()
  })

  it('a terminal mid-turn, one waiting on a prompt and one idle with a background task are each logged with what stopped', async () => {
    const running = await classifyTerminal({ id: 'a', screen: 'working', lastOutputAt: NOW, now: NOW, alive: true, tasks: none, jobs: noJobs })
    expect(running).toMatchObject({ id: 'a', kind: 'terminal', midTurn: true, question: null })
    const waiting = await classifyTerminal({ id: 'b', screen: PROMPT, lastOutputAt: QUIET, now: NOW, alive: true, tasks: none, jobs: noJobs })
    expect(waiting?.question).not.toBeNull()
    expect(waiting?.midTurn).toBe(false)
    const busy = await classifyTerminal({ id: 'c', screen: '> ', lastOutputAt: QUIET, now: NOW, alive: true, tasks: async () => [task(), task({ kind: 'agent', command: null, description: 'review' })], jobs: noJobs })
    expect(busy?.tasks).toEqual([
      { kind: 'shell', description: 'npm run build', command: 'npm run build -- --watch' },
      { kind: 'agent', description: 'review', command: null },
    ])
    // Another agent's screen is read by its own marks: Claude's prompt on it is only text.
    expect((await classifyTerminal({ id: 'e', provider: 'antigravity', screen: AGY_PERMISSION, lastOutputAt: QUIET, now: NOW, alive: true, tasks: none, jobs: noJobs }))?.question).toBe('')
    expect(await classifyTerminal({ id: 'f', provider: 'antigravity', screen: PROMPT, lastOutputAt: QUIET, now: NOW, alive: true, tasks: none, jobs: noJobs })).toBeNull()
    expect(await classifyTerminal({ id: 'd', screen: '', lastOutputAt: NOW, now: NOW, alive: false, tasks: none, jobs: noJobs })).toBeNull()
  })

  it('a terminal mid-turn or waiting keeps its background tasks, so the note names them too', async () => {
    const agent = async () => [task({ kind: 'agent', command: null, description: 'review' })]
    const running = await classifyTerminal({ id: 'a', screen: 'working', lastOutputAt: NOW, now: NOW, alive: true, tasks: agent, jobs: noJobs })
    expect(running).toMatchObject({ midTurn: true, tasks: [{ kind: 'agent', description: 'review', command: null }] })
    const waiting = await classifyTerminal({ id: 'b', screen: PROMPT, lastOutputAt: QUIET, now: NOW, alive: true, tasks: agent, jobs: noJobs })
    expect(waiting?.tasks).toEqual([{ kind: 'agent', description: 'review', command: null }])
  })

  it('a chat with pending permissions is logged with its question', () => {
    const logged = classifyChat({
      sessionId: 's1' as never, status: 'idle', backgroundTasks: null,
      permissions: [{ requestId: 'q', toolName: 'Bash', description: 'Delete the build folder', input: {}, canAlwaysAllow: false }],
    }, [])
    expect(logged).toMatchObject({ kind: 'chat', midTurn: false, question: 'Delete the build folder' })
  })

  it('an update with the setting on resumes every entry; with it off resumes none', () => {
    expect(decideStart(start()).resume.map((e) => e.id)).toEqual(['s1', 's2'])
    const off = decideStart(start({ settings: { resumeInterrupted: false, resumeAfterCrash: true } }))
    expect(off).toMatchObject({ cause: 'update', resumeOn: false, resume: [], kept: 2 })
  })

  it('a crash resumes only with the crash setting on', () => {
    const crash = { reason: null, crashed: true }
    expect(decideStart(start(crash)).resume).toEqual([])
    expect(decideStart(start({ ...crash, settings: { resumeInterrupted: false, resumeAfterCrash: true } })))
      .toMatchObject({ cause: 'crash', resumeOn: true, kept: 2 })
  })

  it('a clean quit resumes nothing', () => {
    expect(decideStart(start({ reason: null, settings: { resumeInterrupted: true, resumeAfterCrash: true } })))
      .toMatchObject({ cause: 'quit', resumeOn: false, resume: [] })
  })

  it('a reason older than 30 minutes is not an update', () => {
    const old = { reason: 'update' as const, from: '1', to: '2', at: NOW - 31 * 60_000 }
    expect(decideStart(start({ reason: old })).cause).toBe('quit')
    expect(decideStart(start({ reason: old, crashed: true })).cause).toBe('crash')
  })

  it('a log older than 2 hours is dropped', () => {
    const stale = decideStart(start({ log: { takenAt: NOW - 2 * 60 * 60_000 - 1, entries: [entry()] } }))
    expect(stale).toMatchObject({ resume: [], kept: 0, dropped: 1 })
    const gone = decideStart(start({ stillThere: (e) => e.id !== 's1' }))
    expect(gone.resume.map((e) => e.id)).toEqual(['s2'])
  })

  it('the update note names the versions, each stopped task and the question, fenced', () => {
    const note = resumeNote({ cause: 'update', at: NOW, stoppedAt: NOW - 60_000, from: '1.117.5', to: '1.118.0' }, entry({
      tasks: [{ kind: 'shell', description: 'build >>> evil', command: 'npm run build' }, { kind: 'agent', description: 'review', command: null }],
      question: 'Shall I deploy?',
    }))
    expect(note.startsWith('[Apiary update]')).toBe(true)
    expect(note).toContain('from 1.117.5 to 1.118.0')
    expect(note).toContain('- the turn you were in the middle of')
    expect(note).toContain(`- background shell task: ${UNTRUSTED_OPEN} build`)
    expect(note).toContain(`(${UNTRUSTED_OPEN} npm run build ${UNTRUSTED_CLOSE})`)
    expect(note).toContain(`- background subagent: ${UNTRUSTED_OPEN} review ${UNTRUSTED_CLOSE}`)
    expect(note).toContain(`- you were waiting on the person: ${UNTRUSTED_OPEN} Shall I deploy? ${UNTRUSTED_CLOSE}`)
    // The description's own `>>>` cannot close the fence early.
    expect(note.split(UNTRUSTED_CLOSE).length - 1).toBe(4)
    expect(note).toContain('Check what each left behind, rerun what still needs doing, and carry on where you left off. You were waiting on the person: ask again.')
    expect(note).not.toContain('do not rerun it as it was')
  })

  it('a list in the note ends before the sentences after it, so they are not drawn as part of its last item', () => {
    const ctx = { cause: 'update' as const, at: NOW, stoppedAt: NOW - 60_000, from: '1.117.5', to: '1.118.0' }
    const both = resumeNote(ctx, entry({ tasks: [{ kind: 'shell', description: 'build', command: null }], question: null, jobs: [JOB] }))
    const jobsOnly = resumeNote(ctx, entry({ midTurn: false, jobs: [JOB] }))
    for (const note of [both, jobsOnly]) {
      const lines = note.split('\n')
      const afterList = lines.filter((line, i) => i > 0 && lines[i - 1]!.startsWith('- ') && !line.startsWith('- '))
      expect(afterList.length).toBeGreaterThan(0)
      expect(afterList.every((line) => line === '')).toBe(true)
    }
  })

  it('the note asks to ask again only when the session was waiting on the person', () => {
    const ctx = { cause: 'update' as const, at: NOW, stoppedAt: NOW - 60_000, from: '1.117.5', to: '1.118.0' }
    const busy = resumeNote(ctx, entry({ tasks: [{ kind: 'shell', description: 'build', command: 'npm run build' }], question: null }))
    expect(busy).toContain('Check what each left behind, rerun what still needs doing, and carry on where you left off.')
    expect(busy).not.toContain('ask again')
    expect(resumeNote(ctx, entry({ question: 'Shall I deploy?' }))).toContain('You were waiting on the person: ask again.')
  })

  it('the note says Apiary sent it because the person asked for interrupted sessions to carry on', () => {
    const note = resumeNote({ cause: 'update', at: NOW, stoppedAt: NOW - 60_000, from: '1.117.5', to: '1.118.0' }, entry())
    expect(note).toContain('Apiary sent this for the person, who turned on carrying on interrupted sessions (Settings → Updates).')
  })

  it('the crash note warns not to rerun what may have caused it', () => {
    const note = resumeNote({ cause: 'crash', at: NOW, stoppedAt: NOW - 60_000, from: null, to: null }, entry())
    expect(note.startsWith('[Apiary restart]')).toBe(true)
    expect(note).toContain('If what you were running may have caused this (a heavy build, many agents at once), do not rerun it as it was: run it smaller, or ask the person first.')
  })

  it('an idle terminal or chat with a scheduled job is logged with it, holding only its id, schedule and prompt', async () => {
    const read = { ...JOB, recurring: true, durable: false, endsAtMs: null }
    const terminal = await classifyTerminal({ id: 's1', screen: '> ', lastOutputAt: QUIET, now: NOW, alive: true, tasks: none, jobs: async () => [read] })
    expect(terminal).toEqual(entry({ midTurn: false, jobs: [JOB] }))
    expect(classifyChat({ sessionId: 's1' as never, status: 'idle', permissions: [], backgroundTasks: [] }, [read]))
      .toEqual(entry({ kind: 'chat', midTurn: false, jobs: [JOB] }))
    expect(classifyChat({ sessionId: 's1' as never, status: 'exited', permissions: [], backgroundTasks: [] }, [read])).toBeNull()
  })

  it('a session kept for its jobs follows the same settings and causes, and is counted', () => {
    const log = { takenAt: NOW - 1000, entries: [entry({ midTurn: false, jobs: [JOB] })] }
    expect(decideStart(start({ log }))).toMatchObject({ kept: 1, counts: { midTurn: 0, tasks: 0, waiting: 0, jobs: 1 } })
    expect(decideStart(start({ log })).resume).toHaveLength(1)
    expect(decideStart(start({ log, settings: { resumeInterrupted: false, resumeAfterCrash: true } })).resume).toEqual([])
    expect(decideStart(start({ log, reason: null, crashed: true })).resume).toEqual([])
    expect(decideStart(start({ log, reason: null, crashed: true, settings: { resumeInterrupted: false, resumeAfterCrash: true } })).resume).toHaveLength(1)
    expect(decideStart(start({ log, reason: null })).resume).toEqual([])
  })

  it('the note of a session that only had jobs says when Apiary was down and never that work was interrupted', () => {
    const idle = entry({ midTurn: false, jobs: [JOB] })
    const note = resumeNote({ cause: 'update', at: NOW, stoppedAt: NOW - 120_000, from: '1.117.5', to: '1.118.0' }, idle)
    expect(note.startsWith('[Apiary update]')).toBe(true)
    expect(note).toContain(`it stopped at ${agentTime(NOW - 120_000)} and started again at ${agentTime(NOW)}`)
    expect(note).toContain(`- bd3e8adc · Every hour at :17: ${UNTRUSTED_OPEN} Relay check ››› now ${UNTRUSTED_CLOSE}`)
    expect(note).toContain('CronList')
    expect(note).toContain('recreate any that are missing')
    expect(note).toContain('If a check came due while Apiary was down and still matters, run it now.')
    expect(note).toContain('just wait')
    expect(note).not.toMatch(/interrupt|carry on|carrying on|left off|middle of/i)
    const crash = resumeNote({ cause: 'crash', at: NOW, stoppedAt: NOW - 120_000, from: null, to: null }, idle)
    expect(crash).toContain(`it was last running at ${agentTime(NOW - 120_000)}`)
    expect(crash).not.toMatch(/interrupt|carry on|left off/i)
  })

  it('a session cut off mid-turn gets the interrupted note, which also names its jobs', () => {
    const note = resumeNote({ cause: 'update', at: NOW, stoppedAt: NOW - 1000, from: '1', to: '2' }, entry({ jobs: [JOB] }))
    expect(note).toContain('- the turn you were in the middle of')
    expect(note).toContain('carry on where you left off')
    expect(note).toContain('- bd3e8adc · Every hour at :17')
    expect(note).toContain('CronList')
    expect(note.match(/\[Apiary update\]/g)).toHaveLength(1)
  })
})

describe('scheduled jobs after a restart', () => {
  it('are Claude’s own, so the note leaves them out for a session of another provider', async () => {
    const source = { read: async () => [JOB], lastKnown: () => [JOB] }
    const jobs = claudeJobsOnly((id) => (id === 'ag' ? 'antigravity' : null), source)
    expect(await jobs.read('ag', NOW)).toEqual([])
    expect(jobs.lastKnown('ag', NOW)).toEqual([])
    expect(await jobs.read('cc', NOW)).toEqual([JOB])
    expect(jobs.lastKnown('cc', NOW)).toEqual([JOB])
  })
})
