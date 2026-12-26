import { describe, expect, it } from 'vitest'
import { auditFailure, runCheck } from '../../.claude/hooks/runCheck.mjs'

const node = (code: string): [string, string[]] => [process.execPath, ['-e', code]]
const HANGS = 'console.log("first file passed"); setInterval(() => {}, 1000)'

describe('a check of the definition of done', () => {
  it('on GitHub shows its output as it comes, and ends a command that hangs with what it had', async () => {
    const shown: string[] = []
    const result = await runCheck(...node(HANGS), { cwd: process.cwd(), live: true, limitMs: 3000, show: (chunk) => { shown.push(chunk) } })
    expect(result).toEqual({ status: null, output: 'first file passed\n', timedOut: true })
    expect(shown.join('')).toBe('first file passed\n')
  })

  it('ends what the hung command started too', async () => {
    const child = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }); console.log(c.pid); setInterval(() => {}, 1000)`
    const { output } = await runCheck(...node(child), { cwd: process.cwd(), live: true, limitMs: 3000, show: () => undefined })
    const pid = Number(output)
    expect(pid).toBeGreaterThan(0)
    await expect.poll(() => { try { return process.kill(pid, 0) } catch { return false } }).toBe(false)
  })

  it('elsewhere prints nothing of its own', async () => {
    const shown: string[] = []
    const show = (chunk: string): void => { shown.push(chunk) }
    const code = 'console.log("out"); console.error("err"); process.exit(3)'
    expect(await runCheck(...node(code), { cwd: process.cwd(), live: false, show })).toEqual({ status: 3, output: 'out\nerr\n', timedOut: false })
    expect(shown).toEqual([])
    expect(await runCheck(...node(code), { cwd: process.cwd(), live: true, show })).toMatchObject({ status: 3, timedOut: false })
    expect(shown.join('')).toContain('out')
  })
})

describe('what a failed UI audit says', () => {
  it('names the defects and the wait a page got stuck in, and leaves out the rest', () => {
    const output = [
      ' ✓ chromium tests/component/ui/a.ui.test.tsx (2 tests)', '  cut-off: button.send: 4px (a--paper-620.png)',
      'Error: Stuck: moving the pointer did not end in 30.0 s ("a", paper at 620 px).', 'The page: document visible; no frame seen in 31.0 s.', '    at bounded (pageWait.ts:80)',
    ].join('\n')
    expect(auditFailure({ output, timedOut: false }).split('\n')).toEqual([
      '  cut-off: button.send: 4px (a--paper-620.png)', 'Error: Stuck: moving the pointer did not end in 30.0 s ("a", paper at 620 px).', 'The page: document visible; no frame seen in 31.0 s.',
    ])
  })

  it('shows the last lines of a run that was stopped, or that failed without naming a defect', () => {
    expect(auditFailure({ output: ' ✓ a.ui.test.tsx\n\n ✓ b.ui.test.tsx\n', timedOut: true })).toBe('It did not end by itself and was stopped. Its last lines:\n ✓ a.ui.test.tsx\n ✓ b.ui.test.tsx')
    expect(auditFailure({ output: 'Browser connection was closed\n', timedOut: false })).toBe('Browser connection was closed')
  })
})
