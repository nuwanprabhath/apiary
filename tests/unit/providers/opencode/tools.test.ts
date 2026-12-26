import { describe, expect, it } from 'vitest'
import { describeTool } from '@shared/chatTimeline'
import { openCodeOutput, openCodeTool } from '../../../../src/main/providers/opencode/tools'

const diff = (path: string, oldText: string | null, newText: string) => ({ type: 'diff', path, oldText, newText })

describe('the name and input of a call', () => {
  it.each<[string, Record<string, unknown>, unknown]>([
    ['a command', { name: 'shell', title: 'npm test', rawInput: { command: 'npm test' } }, { name: 'Bash', input: { command: 'npm test' } }],
    ['a command known by its title only', { name: 'shell', title: 'npm test' }, { name: 'Bash', input: { command: 'npm test' } }],
    ['a command not said yet', { name: 'shell', title: 'shell', rawInput: {} }, { name: 'Bash', input: {} }],
    ['an edit', { name: 'edit', content: [diff('/p/a.ts', 'a', 'b')] }, { name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } }],
    ['a new file', { name: 'write', content: [diff('/p/a.ts', null, 'b')] }, { name: 'Write', input: { file_path: '/p/a.ts', content: 'b' } }],
    ['a file written over', { name: 'write', content: [diff('/p/a.ts', 'a', 'b')] }, { name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } }],
    ['a patch of two files', { name: 'patch', content: [diff('/a', '1', '2'), diff('/b', '3', '4')] },
      { name: 'Edit', input: { files: [{ file_path: '/a', old_string: '1', new_string: '2' }, { file_path: '/b', old_string: '3', new_string: '4' }] } }],
    ['an edit with no diff yet', { name: 'edit', locations: [{ path: '/p/a.ts' }], rawInput: { odd: 1 } }, { name: 'Edit', input: { odd: 1, file_path: '/p/a.ts' } }],
    ['a read', { name: 'read', locations: [{ path: '/p/a.ts' }] }, { name: 'Read', input: { file_path: '/p/a.ts' } }],
    ['a search', { name: 'grep', rawInput: { pattern: 'x' } }, { name: 'Grep', input: { pattern: 'x' } }],
    ['a search that does not say for what', { name: 'glob', title: 'all files', rawInput: { q: 1 } }, { name: 'glob', input: { q: 1, description: 'all files' } }],
    ['a page', { name: 'webfetch', rawInput: { url: 'https://a.b' } }, { name: 'WebFetch', input: { url: 'https://a.b' } }],
    ['a subagent', { name: 'subagent', title: 'Look around', rawInput: { prompt: 'Look' } }, { name: 'Agent', input: { prompt: 'Look', description: 'Look around' } }],
    ['a tool nobody knows', { name: 'github_issue', title: 'Issue 4', kind: 'other', rawInput: { n: 4 } }, { name: 'github_issue', input: { n: 4, description: 'Issue 4' } }],
    ['a tool without a name', { title: 'Something' }, { name: 'Something', input: { description: 'Something' } }],
    ['a call without anything', {}, { name: 'tool', input: {} }],
    ['fields of the wrong kind', { name: 7, title: [], rawInput: 'x', content: 'y', locations: 3 }, { name: 'tool', input: {} }],
  ])('%s', (_what, call, shown) => { expect(openCodeTool(call)).toEqual(shown) })

  it('shows what it was given, also when it has no field a row is drawn by', () => {
    for (const name of ['read', 'glob', 'grep', 'webfetch', 'subagent', 'edit']) {
      const shown = openCodeTool({ name, rawInput: { odd: 'mark' } })
      expect(describeTool(shown.name, shown.input).input).toContain('mark')
    }
  })
})

describe('what a call gave back', () => {
  it.each<[string, Record<string, unknown>, unknown]>([
    ['text', { status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'a\r\nb' } }] }, { content: 'a\nb', isError: false }],
    ['a change, which is shown with the call', { status: 'completed', content: [diff('/a', '1', '2')] }, { content: '', isError: false }],
    ['a kind nobody can draw', { status: 'completed', content: [{ type: 'terminal' }] }, { content: '[OpenCode sent something Apiary cannot show here: "terminal"]', isError: false }],
    ['a failure and its words once', { status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'No' } }], rawOutput: { error: 'No' } }, { content: 'No', isError: true }],
    ['a failure without words', { status: 'failed', rawOutput: { error: 7 } }, { content: 'It failed, and OpenCode did not say why.', isError: true }],
  ])('%s', (_what, call, output) => { expect(openCodeOutput(call)).toEqual(output) })
})
