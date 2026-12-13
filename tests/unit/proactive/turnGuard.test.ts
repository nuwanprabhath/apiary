import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { turnGuardSettings } from '../../../src/main/residents/claudeSettings'
import { hookDecision, writeTurnOrigin } from '../../../src/main/proactive/turnGuard'

const SCRIPT = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')

describe('the proactive turn guard', () => {
  it.each(['mcp__apiary__offer', 'mcp__apiary__gitlab_read', 'Read', 'Grep', 'Glob'])('allows %s in a proactive turn', (t) => {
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

  describe('the hook script agrees with hookDecision', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-guard-hook-'))
    const file = join(dir, 'turn.json')
    const run = (input: string, path = file): { stdout: string; status: number | null } =>
      spawnSync(process.execPath, [SCRIPT, path], { input, encoding: 'utf8' })
    /** What the hook decides: it only ever prints a deny; printing nothing leaves the decision to Claude Code. */
    const ask = (tool: string, path = file, command?: string): string => {
      const out = run(JSON.stringify({ tool_name: tool, ...(command === undefined ? {} : { tool_input: { command } }) }), path).stdout
      return out === '' ? 'allow' : (JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    it('prints nothing at all when it allows, so no tool is pre-approved', () => {
      writeFileSync(file, JSON.stringify({ origin: 'user' }))
      expect(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }))).toMatchObject({ stdout: '', status: 0 })
    })
    it('garbage on stdin denies instead of crashing open', () => {
      const out = run('not json at all')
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
    ])('denies the shell command %s in every turn but the person\'s own, an investigation included', (command) => {
      for (const origin of ['note', 'cycle', 'own', 'investigation', 'proactive']) {
        writeFileSync(file, JSON.stringify({ origin }))
        expect({ origin, decision: ask('Bash', file, command) }).toEqual({ origin, decision: 'deny' })
      }
    })
    it.each(['glab ci retry 5 -R g/p', 'glab ci cancel 3', 'glab mr create', 'git push'])('leaves %s in the person\'s own turn to the normal permission prompt', (command) => {
      for (const origin of ['user', 'slack']) {
        writeFileSync(file, JSON.stringify({ origin }))
        expect(ask('Bash', file, command)).toBe('allow')
      }
    })
    it.each([
      'glab api projects/1/jobs/2', 'glab api -X GET projects/1', 'glab api --method=get x', 'glab ci status', 'glab ci view', 'glab mr list', 'glab mr view 4',
      "bash -lc 'git status'", "sh -ec 'glab ci status'", 'if true; then git log; fi', 'for x in a; do glab mr view 1; done', '! git diff', '( git status )', 'time git log',
      'git \\\nstatus', 'glab mr list \\\n --all',
      'git status', 'git log -1', 'git -C dir diff', 'echo "git push is a word"', 'grep push file', 'ls && git fetch',
    ])('lets the shell command %s through to the normal permission flow', (command) => {
      writeFileSync(file, JSON.stringify({ origin: 'user' }))
      expect(ask('Bash', file, command)).toBe('allow')
    })
    const origins: (string | null)[] = ['proactive', 'user', 'slack', 'note', 'cycle', 'own', 'investigation', 'garbage', null]
    const tools = ['Bash', 'Write', 'Read', 'Grep', 'Glob', 'Agent', 'mcp__apiary__offer', 'mcp__claude_ai_Gitlab__create_note']
    for (const origin of origins) {
      it(`origin ${String(origin)}`, () => {
        const path = origin === null ? join(dir, 'absent.json') : file
        if (origin !== null) writeFileSync(file, JSON.stringify({ origin }))
        for (const tool of tools) expect(ask(tool, path), `${String(origin)} ${tool}`).toBe(hookDecision(origin, tool))
      })
    }
    it('a file that is not JSON denies Bash', () => {
      writeFileSync(file, 'not json')
      expect(ask('Bash')).toBe('deny')
      expect(hookDecision('unreadable', 'Bash')).toBe('deny')
    })
  })
})
