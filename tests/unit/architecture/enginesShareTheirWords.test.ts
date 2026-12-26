import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { read, walk } from './allowlist'

/**
 * Each folder of `src/main/providers` is one agent's, or something all of them use, and Claude's own engine is
 * `src/main/chat`. The same sentence in two of them marks the same work done twice: one copy is mended and the other
 * is not.
 */
const PROVIDERS = 'src/main/providers/'
const CLAUDES_ENGINE = 'src/main/chat'

const folderOf = (file: string): string | null => {
  if (!file.startsWith(PROVIDERS)) return CLAUDES_ENGINE
  const [folder, ...rest] = file.slice(PROVIDERS.length).split('/')
  return rest.length === 0 || folder === undefined ? null : folder
}

/** Three words in a row: not a path, an id or a command. */
const isSentence = (text: string): boolean => /(?:^|\s)[A-Za-z']+ [a-z']+ [a-z']+/.test(text)

function sentencesIn(file: string, source: string): string[] {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text.trim())
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true))
  return found.filter(isSentence)
}

function writtenTwice(sources: ReadonlyMap<string, string>): string[] {
  const homes = new Map<string, Set<string>>()
  for (const [file, source] of sources) {
    const folder = folderOf(file)
    if (folder === null) continue
    for (const text of sentencesIn(file, source)) homes.set(text, (homes.get(text) ?? new Set()).add(folder))
  }
  return [...homes].filter(([, folders]) => folders.size > 1).map(([text, folders]) => `"${text}": ${[...folders].sort().join(', ')}`)
}

describe('what two engines say', () => {
  it('is written once', () => {
    const files = walk([PROVIDERS.slice(0, -1), CLAUDES_ENGINE], ['.ts'])
    expect(files.length).toBeGreaterThan(80)
    expect(writtenTwice(new Map(files.map((file) => [file, read(file)]))),
      'put the sentence in providers/program/words.ts, and look at the code round it: what both engines do belongs in providers/program/ or agentAdapter.ts').toEqual([])
  })

  it('is found in a text, in the parts of a template, and not within one folder', () => {
    const at = (path: string): string => `${PROVIDERS}${path}`
    expect(writtenTwice(new Map([
      [at('codex/a.ts'), "throw new Error('The chat was stopped')"],
      [at('acp/b.ts'), "const STOPPED = 'The chat was stopped'\nthrow new Error(`${label} has no such permission mode`)"],
      [at('opencode/c.ts'), 'throw new Error(`${name} has no such permission mode`)\nconst kind = "tool_call_update"'],
      [at('acp/d.ts'), "const kind = 'tool_call_update'\nconst own = 'Only this engine says so'"],
      [at('acp/e.ts'), "const again = 'Only this engine says so'"],
    ]))).toEqual(['"The chat was stopped": acp, codex', '"has no such permission mode": acp, opencode'])
  })
})
