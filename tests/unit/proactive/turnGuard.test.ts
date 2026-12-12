import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hookDecision, REGENT_DISALLOWED, writeTurnOrigin } from '../../../src/main/proactive/turnGuard'

const SCRIPT = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')

describe('the proactive turn guard', () => {
  it.each(['mcp__apiary__offer', 'mcp__apiary__gitlab_read', 'Read', 'Grep', 'Glob'])('allows %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('allow')
  })
  it.each(['Bash', 'Write', 'Edit', 'Agent', 'WebFetch', 'mcp__claude_ai_Gitlab__create_note', 'NotebookEdit'])('denies %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('deny')
  })
  it.each(['user', 'slack', 'note', 'cycle', 'own', null])('allows Bash when the origin is %s', (o) => {
    expect(hookDecision(o, 'Bash')).toBe('allow')
  })
  it('an unreadable origin file counts as proactive (fails closed)', () => {
    expect(hookDecision('garbage', 'Bash')).toBe('deny')
  })
  it('the prefix blocks name the CI and MR writes', () => {
    expect(REGENT_DISALLOWED).toEqual(expect.arrayContaining(['Bash(glab ci retry:*)', 'Bash(glab ci cancel:*)', 'Bash(glab mr merge:*)', 'Bash(git push:*)']))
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
    const ask = (tool: string, path = file): string => {
      const run = spawnSync(process.execPath, [SCRIPT, path], { input: JSON.stringify({ tool_name: tool }), encoding: 'utf8' })
      return (JSON.parse(run.stdout) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    const origins: (string | null)[] = ['proactive', 'user', 'slack', 'note', 'cycle', 'own', 'garbage', null]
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
