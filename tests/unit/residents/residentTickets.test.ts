import { describe, expect, it, vi } from 'vitest'
import { readTickets, runTicketAction, type RunIn, type TicketResident } from '../../../src/main/residents/residentTickets'
import { commandWithData } from '../../../src/main/residents/quickActions'
import { SCOUT_TICKETS } from '../../../src/main/residents/kinds/scout'

const LIST = JSON.stringify({ sections: [{ id: 'picks', title: 'Top picks', rows: [], backlogged: [] }] })
const CTX = { options: { project: 'group/project', repoPath: '' }, bins: { tka: () => ['python3', '/res/tka/bin/tka'] } }

const scout = (): TicketResident => ({ config: { name: 'Scout' }, kind: { tickets: SCOUT_TICKETS }, ready: Promise.resolve() })

/** Runs as the service does: the template expanded, the data appended; records each command. */
function execOf(answer: (argv: string[]) => Promise<string> = () => Promise.resolve(LIST)): { run: RunIn; seen: string[][] } {
  const seen: string[][] = []
  const run: RunIn = (argv, data = []) => {
    const cmd = commandWithData(argv, data, CTX)
    seen.push(cmd)
    return answer(cmd)
  }
  return { run, seen }
}

/** An error as createExec throws it: the message has the command line, the cause has the streams. */
const execError = (cause: Record<string, unknown>): Error =>
  new Error('Command failed: python3 /res/tka/bin/tka note 7 -- my secret note', { cause: { stdout: '', stderr: '', ...cause } })

describe("Scout's ticket commands", () => {
  it('lists every section as JSON, with no tier', () => {
    expect(SCOUT_TICKETS.listArgv).toEqual(['{bin:tka}', 'list', '--json', '--limit', '20'])
  })

  it('maps each action to its tka command; a note is data after --', () => {
    expect(SCOUT_TICKETS.actionCommand({ iid: 12, kind: 'note', text: 'ask Sam' })).toEqual({ argv: ['{bin:tka}', 'note', '12', '--'], data: ['ask Sam'] })
    expect(SCOUT_TICKETS.actionCommand({ iid: 12, kind: 'clearNote' })).toEqual({ argv: ['{bin:tka}', 'note', '12', '--clear'], data: [] })
    expect(SCOUT_TICKETS.actionCommand({ iid: 12, kind: 'backlog' })).toEqual({ argv: ['{bin:tka}', 'backlog', '12'], data: [] })
    expect(SCOUT_TICKETS.actionCommand({ iid: 12, kind: 'unbacklog' })).toEqual({ argv: ['{bin:tka}', 'unbacklog', '12'], data: [] })
  })

  it.each(['-x', '--clear', '{bin:tka}', '{option:project}', '{option:repoPath}', 'two words; "quoted"'])('the note %s reaches tka as one literal argument after --', async (text) => {
    const { run, seen } = execOf()
    await runTicketAction(scout(), { iid: 7, kind: 'note', text }, run)
    expect(seen[0]).toEqual(['python3', '/res/tka/bin/tka', 'note', '7', '--', text])
  })
})

describe('readTickets and runTicketAction', () => {
  it('reads and checks the list', async () => {
    const { run, seen } = execOf()
    expect((await readTickets(scout(), run))?.sections[0]?.id).toBe('picks')
    expect(seen).toEqual([['python3', '/res/tka/bin/tka', 'list', '--json', '--limit', '20']])
  })

  it('answers null when tka has no list yet', async () => {
    expect(await readTickets(scout(), execOf(() => Promise.resolve('{"sections": []}')).run)).toBeNull()
  })

  it('refuses a list of the wrong shape', async () => {
    await expect(readTickets(scout(), execOf(() => Promise.resolve('{"sections": [{"id": 1}]}')).run)).rejects.toThrow('cannot read')
  })

  it('refuses a kind without tickets, running nothing', async () => {
    const run = vi.fn(() => Promise.resolve(LIST))
    const desk: TicketResident = { config: { name: 'MR desk' }, kind: {}, ready: Promise.resolve() }
    await expect(runTicketAction(desk, { iid: 1, kind: 'backlog' }, run)).rejects.toThrow('MR desk keeps no ticket list')
    await expect(readTickets(desk, run)).rejects.toThrow('keeps no ticket list')
    expect(run).not.toHaveBeenCalled()
  })

  it('runs the action, then answers the list after it', async () => {
    const { run, seen } = execOf()
    await runTicketAction(scout(), { iid: 7, kind: 'backlog' }, run)
    expect(seen.map((c) => c.slice(2))).toEqual([['backlog', '7'], ['list', '--json', '--limit', '20']])
  })

  it("names tka's stderr line, never the command line", async () => {
    const run: RunIn = () => Promise.reject(execError({ code: 2, stderr: 'usage: tka note …\nA note is at most 2000 characters; this one is 2400.\n' }))
    await expect(runTicketAction(scout(), { iid: 7, kind: 'note', text: 'my secret note' }, run)).rejects.toThrow(/^Scout failed: A note is at most 2000 characters; this one is 2400\.$/)
  })

  it('a failure with nothing on stderr says only that it failed', async () => {
    const run: RunIn = () => Promise.reject(execError({ code: 1 }))
    await expect(runTicketAction(scout(), { iid: 7, kind: 'note', text: 'my secret note' }, run)).rejects.toThrow(/^Scout failed$/)
  })

  it('a timeout or kill says it did not answer in time', async () => {
    const run: RunIn = () => Promise.reject(execError({ killed: true, signal: 'SIGTERM' }))
    await expect(readTickets(scout(), run)).rejects.toThrow(/^Scout did not answer in time$/)
  })
})
