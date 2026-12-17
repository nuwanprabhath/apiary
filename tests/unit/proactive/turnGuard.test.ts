import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { turnGuardSettings } from '../../../src/main/residents/claudeSettings'
import { hookDecision, writeTurnOrigin } from '../../../src/main/proactive/turnGuard'

const SCRIPT = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')

describe('the proactive turn guard', () => {
  it.each(['mcp__apiary__offer', 'mcp__apiary__gitlab_read', 'Read', 'Grep', 'Glob', 'ToolSearch'])('allows %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('allow')
  })
  it.each(['Bash', 'Write', 'Edit', 'Agent', 'WebFetch', 'mcp__claude_ai_Gitlab__create_note', 'NotebookEdit'])('denies %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('deny')
  })
  it('a missing turn.json denies (fails closed)', () => {
    expect(hookDecision(null, 'Bash')).toBe('deny')
    expect(hookDecision(null, 'Read')).toBe('deny')
  })
  it.each(['user', 'slack', 'note', 'cycle', 'own', 'investigation'])('allows Bash when the origin is %s', (o) => {
    expect(hookDecision(o, 'Bash')).toBe('allow')
  })
  it('an unreadable origin file counts as proactive (fails closed)', () => {
    expect(hookDecision('garbage', 'Bash')).toBe('deny')
  })

  it('writes turn.json with only the origin, readable by its owner alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-guard-'))
    writeTurnOrigin(dir, 'proactive')
    expect(JSON.parse(readFileSync(join(dir, 'turn.json'), 'utf8'))).toEqual({ origin: 'proactive' })
    expect(statSync(join(dir, 'turn.json')).mode & 0o777).toBe(0o600)
  })

  // Each case spawns the real hook script, several hundred in all: the spawns of a case run side by
  // side, and the cases run concurrently, each reading an origin file no other case writes.
  describe.concurrent('the hook script agrees with hookDecision', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-guard-hook-'))
    let written = 0
    const fileWith = (contents: string): string => {
      const path = join(dir, `turn-${String(++written)}.json`)
      writeFileSync(path, contents)
      return path
    }
    const ORIGIN_FILES = new Map(['user', 'slack', 'note', 'cycle', 'own', 'investigation', 'proactive'].map((o) => [o, fileWith(JSON.stringify({ origin: o }))]))
    const fileOf = (origin: string): string => ORIGIN_FILES.get(origin) ?? fileWith(JSON.stringify({ origin }))
    const run = (input: string, path: string): Promise<{ stdout: string; status: number | null }> =>
      new Promise((done, fail) => {
        const child = spawn(process.execPath, [SCRIPT, path], { stdio: ['pipe', 'pipe', 'ignore'] })
        let stdout = ''
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
        child.on('error', fail)
        child.on('close', (status) => { done({ stdout, status }) })
        child.stdin.end(input)
      })
    /** What the hook decides: it only ever prints a deny; printing nothing leaves the decision to Claude Code. */
    const ask = async (tool: string, path: string, command?: string): Promise<string> => {
      const out = (await run(JSON.stringify({ tool_name: tool, ...(command === undefined ? {} : { tool_input: { command } }) }), path)).stdout
      return out === '' ? 'allow' : (JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    it('prints nothing at all when it allows, so no tool is pre-approved', async () => {
      expect(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }), fileOf('user'))).toMatchObject({ stdout: '', status: 0 })
    })
    it('garbage on stdin denies instead of crashing open', async () => {
      const out = await run('not json at all', fileOf('user'))
      expect(out.status).toBe(0)
      expect(JSON.parse(out.stdout)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    })
    it('the settings command exits 2 when node cannot start', () => {
      const settings = turnGuardSettings('/space', '/hook.mjs') as { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }
      const command = settings.hooks.PreToolUse[0]?.hooks[0]?.command ?? ''
      expect(spawnSync('/bin/sh', ['-c', command], { env: { PATH: '/nonexistent' } }).status).toBe(2)
    })
    it.each([
      'glab api projects/1/jobs/2/retry -X POST', 'glab api -XPOST projects/1/jobs/2/retry', 'glab api --method=POST x', 'glab api --method POST x',
      'glab api x -f a=b', 'glab api x -F a=b', 'glab api x --field a=b', 'glab api x --raw-field a=b', 'glab api x --input body.json', 'glab api graphql',
      'git -C dir push', 'git -c a=b push origin main', 'git --git-dir=/x push', 'env glab ci retry 5', 'FOO=1 BAR=2 git push', '/opt/homebrew/bin/glab ci cancel 3',
      'glab mr create', 'glab mr update 4', 'glab mr merge 4', 'glab mr approve 4', 'glab mr note 4 -m x', 'glab ci run', 'glab ci retry', 'glab ci cancel', 'glab ci delete 1',
      "bash -lc 'git push'", "sh -ec 'glab ci retry 1'", "bash -xc 'git push'", 'zsh -c "env glab mr merge 4"',
      'if true; then git push; fi', 'for x in a; do glab ci retry 1; done', 'while true; do git push; done', '! git push', '{ git push; }', '( git push )', 'time git push',
      'if false; then :; else git push; fi', 'until false; do glab ci cancel 2; done',
      'glab mr accept 4', 'glab mr new', 'glab mr for 4',
      'git \\\npush', 'glab ci \\\n  retry 1', 'git push \\\n origin',
      'echo hi && glab ci retry 3', 'ls | git push', 'bash -c "git push"', 'glab -R g/p mr merge 4', 'echo $(git push)',
    ])('denies the shell command %s in every turn but the person\'s own, an investigation included', async (command) => {
      const origins = ['note', 'cycle', 'own', 'investigation', 'proactive']
      const decisions = await Promise.all(origins.map(async (origin) => ({ origin, decision: await ask('Bash', fileOf(origin), command) })))
      for (const [i, origin] of origins.entries()) expect(decisions[i]).toEqual({ origin, decision: 'deny' })
    })
    it.each(['glab ci retry 5 -R g/p', 'glab ci cancel 3', 'glab mr create', 'git push'])('leaves %s in the person\'s own turn to the normal permission prompt', async (command) => {
      const decisions = await Promise.all(['user', 'slack'].map((origin) => ask('Bash', fileOf(origin), command)))
      for (const decision of decisions) expect(decision).toBe('allow')
    })
    it.each([
      'glab api projects/1/jobs/2', 'glab api -X GET projects/1', 'glab api --method=get x', 'glab ci status', 'glab ci view', 'glab mr list', 'glab mr view 4',
      "bash -lc 'git status'", "sh -ec 'glab ci status'", 'if true; then git log; fi', 'for x in a; do glab mr view 1; done', '! git diff', '( git status )', 'time git log',
      'git \\\nstatus', 'glab mr list \\\n --all',
      'git status', 'git log -1', 'git -C dir diff', 'echo "git push is a word"', 'grep push file', 'ls && git fetch',
    ])('lets the shell command %s through to the normal permission flow', async (command) => {
      expect(await ask('Bash', fileOf('user'), command)).toBe('allow')
    })
    const origins: (string | null)[] = ['proactive', 'user', 'slack', 'note', 'cycle', 'own', 'investigation', 'garbage', null]
    const tools = ['Bash', 'Write', 'Read', 'Grep', 'Glob', 'Agent', 'mcp__apiary__offer', 'mcp__claude_ai_Gitlab__create_note']
    for (const origin of origins) {
      it(`origin ${String(origin)}`, async () => {
        const path = origin === null ? join(dir, 'absent.json') : fileOf(origin)
        const decisions = await Promise.all(tools.map((tool) => ask(tool, path)))
        for (const [i, tool] of tools.entries()) expect(decisions[i], `${String(origin)} ${tool}`).toBe(hookDecision(origin, tool))
      })
    }
    it('a file that is not JSON denies Bash', async () => {
      expect(await ask('Bash', fileWith('not json'))).toBe('deny')
      expect(hookDecision('unreadable', 'Bash')).toBe('deny')
    })
  })
})
