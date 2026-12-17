import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Terminal } from '@xterm/headless'
import { describe, expect, it } from 'vitest'
import { classifyActivity } from '@shared/activity'
import { readTerminalPrompt } from '@shared/terminalPrompt'

/** The work machine's screen (2.1.351): EnterWorktree's permission box, as the session's terminal drew it. */
const WORKTREE_BOX = [
  '● Create the worktree off origin/main in the usual paratoo-fdcp.worktrees/ folder, then switch the session into it.',
  '  Ran 1 shell command',
  '● Entering worktree(/home/me/projects/app.worktrees/3311-patch-sharp)',
  '────────────────────────────────────────────────────────',
  ' Tool use',
  ' │ Creates an isolated worktree (via git or configured hooks) and',
  ' │ switches the session into it',
  '',
  ' Entering',
  ' worktree(/home/me/projects/app.worktrees/3311-patch-sharp)',
  '',
  ' │ permission-root relocation to',
  ' │ "/home/me/projects/app.worktrees/3311-patch-sharp" — a',
  ' │ model-supplied worktree outside .claude/worktrees/',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. No',
  '',
  ' tab to amend · ctrl+x r to report unwanted prompt · esc to cancel',
].join('\n')

const FIXTURES = join(__dirname, '../fixtures/activity')

/** A recording's last screen, drawn at the size it was recorded at. */
async function screenOf(name: string): Promise<string> {
  const term = new Terminal({ cols: 120, rows: 40, allowProposedApi: true })
  await new Promise<void>((resolve) => { term.write(readFileSync(join(FIXTURES, name), 'utf8'), resolve) })
  const buf = term.buffer.active
  const out: string[] = []
  for (let i = buf.viewportY; i < buf.viewportY + term.rows; i++) out.push(buf.getLine(i)?.translateToString(true) ?? '')
  term.dispose()
  return out.join('\n')
}

describe('what Claude waits on in a terminal, read off its screen', () => {
  it('a permission box: its question, its options and what the tool will do', () => {
    expect(readTerminalPrompt(WORKTREE_BOX)).toEqual({
      tabs: [],
      question: 'Do you want to proceed?',
      options: [{ key: '1', label: 'Yes', description: '' }, { key: '2', label: 'No', description: '' }],
      context: [
        'switches the session into it', 'Entering', 'worktree(/home/me/projects/app.worktrees/3311-patch-sharp)',
        'permission-root relocation to', '"/home/me/projects/app.worktrees/3311-patch-sharp" — a', 'model-supplied worktree outside .claude/worktrees/',
      ],
    })
  })

  it('the lower-case footer still reads as a waiting prompt', () => {
    expect(classifyActivity(WORKTREE_BOX.replace('Do you want to proceed?', 'Allow this?'), 0, 60_000, true)).toBe('waiting')
  })

  it('nothing for a screen with no choice open', () => {
    expect(readTerminalPrompt('● Done.\n────────\n❯ \n────────\n  ⏵⏵ auto mode on (shift+tab to cycle)')).toBeNull()
  })

  // The chat once read only the AskUserQuestion picker, so a permission box left it blank while the
  // session waited. Every recorded screen the tab calls waiting must give the chat a card.
  it.each(readdirSync(FIXTURES).filter((n) => n.endsWith('.txt')))('%s: waiting exactly when there is a card', async (name) => {
    const screen = await screenOf(name)
    const waiting = classifyActivity(screen, 0, 60_000, true) === 'waiting'
    expect(readTerminalPrompt(screen) !== null).toBe(waiting)
  })
})
