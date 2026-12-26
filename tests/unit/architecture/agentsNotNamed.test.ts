import { describe, expect, it } from 'vitest'
import { read, walk } from './allowlist'

/**
 * What is done for every agent goes over the registry and the descriptors, so an agent is added in its own folder,
 * in `shared/providers/` and in the one list (`app/agents.ts`), and nowhere here.
 */
const FOR_EVERY_AGENT = ['src/main/plugins', 'src/main/statusBar', 'src/main/app/meters.ts', 'src/main/app/providersContainer.ts', 'src/main/providers/helperAccess.ts']
const OWN_FOLDER = /^src\/main\/statusBar\/claudeUsage\//
/** `CLAUDE.md` is a file of ours. */
const NAME = /claude(?!\.md)|anthropic|antigravity|\bagy\b|codex|opencode/i

const namesIn = (text: string): string[] => text.split('\n').filter((line) => NAME.test(line)).map((line) => line.trim())

describe('what is done for every agent', () => {
  const files = FOR_EVERY_AGENT.flatMap((path) => (path.endsWith('.ts') ? [path] : walk([path], ['.ts']))).filter((file) => !OWN_FOLDER.test(file))

  it('names none of them', () => {
    const named = files.flatMap((file) => namesIn(read(file)).map((line) => `${file}: ${line}`))
    expect(named, 'read it from the registry or the descriptor, or move it to the agent’s own folder or `app/agents.ts`').toEqual([])
  })

  it('finds a name in code, in a path and in a comment', () => {
    expect(namesIn("if (id === 'antigravity') x()\nimport { a } from '../claudeUsage/a'\n// as Codex does\n// see CLAUDE.md\nreturn id")).toHaveLength(3)
  })
})
