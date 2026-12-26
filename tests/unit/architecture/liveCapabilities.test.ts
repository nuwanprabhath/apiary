/**
 * What an agent can do is narrowed by what its program said, so a screen that reads the descriptor
 * (`PROVIDERS[id].capabilities`, `capabilitiesOf`) offers controls main then refuses.
 */
import { join } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { read, ROOT } from './allowlist'

const RENDERER = 'src/renderer'
/** Where the live answer is made: it falls back on the descriptor before main has answered. */
const HOME = `${RENDERER}/state/providersStore.ts`

const isDescriptors = (e: ts.Expression): boolean => (ts.isIdentifier(e) && e.text === 'PROVIDERS')
  || ((ts.isElementAccessExpression(e) || ts.isPropertyAccessExpression(e)) && isDescriptors(e.expression))

/** The lines of `text` that read a declared capability. */
function staticReads(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const reads = ts.isImportSpecifier(node)
      ? (node.propertyName ?? node.name).text === 'capabilitiesOf'
      : ts.isPropertyAccessExpression(node)
        ? node.name.text === 'capabilities' && isDescriptors(node.expression)
        : ts.isBindingElement(node) && (node.propertyName ?? node.name).getText() === 'capabilities'
          && ts.isVariableDeclaration(node.parent.parent) && node.parent.parent.initializer !== undefined
          && isDescriptors(node.parent.parent.initializer)
    if (reads) found.push(`${file}:${String(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)}`)
    node.forEachChild(visit)
  }
  visit(source)
  return found
}

describe('what an agent can do', () => {
  it('is read from the live answer on screen', () => {
    const files = ts.sys.readDirectory(join(ROOT, RENDERER), ['.ts', '.tsx']).map((f) => f.slice(ROOT.length + 1))
    expect(files).toContain(HOME)
    expect(
      files.filter((f) => f !== HOME).flatMap((f) => staticReads(f, read(f))),
      'use `useCapabilities(provider)`, or `useCapabilitiesOf()` for a list, from state/providersStore.ts',
    ).toEqual([])
  })

  it.each([
    ['the helper', "import { agentText, capabilitiesOf } from '@shared/providers'"],
    ['the helper renamed', "import { capabilitiesOf as can } from '@shared/providers'"],
    ['by id', 'const movable = PROVIDERS[id].capabilities.sessions.move'],
    ['by name', 'const all = PROVIDERS.claude.capabilities'],
    ['taken apart', 'const { capabilities } = PROVIDERS[id]'],
  ])('%s is found', (_, text) => {
    expect(staticReads('x.tsx', text)).toEqual(['x.tsx:1'])
  })

  it('the live answer is not', () => {
    expect(staticReads('x.tsx', 'const { capabilities } = useProviderInfo(id); const a = info.capabilities; const { text } = PROVIDERS[id]')).toEqual([])
  })
})
