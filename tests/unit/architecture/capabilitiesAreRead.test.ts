/**
 * Every capability `shared/domain/provider.ts` declares is read somewhere. One that only sits in the
 * table reads as a limit and stops nobody: Fork and moving a session were both offered for an agent
 * whose entry said it could do neither. A provider's own folder and the descriptors do not count: they
 * say what can be done, and stop nobody.
 */
import { dirname, join, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')
const DOMAIN = join(ROOT, 'src/shared/domain/provider.ts')

function filesOf(config: string): { files: string[]; options: ts.CompilerOptions } {
  const path = join(ROOT, config)
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(path, (f) => ts.sys.readFile(f)).config, ts.sys, dirname(path))
  return { files: parsed.fileNames.filter((f) => f.startsWith(join(ROOT, 'src/'))), options: parsed.options }
}

/** What declares and narrows the capabilities, against which a read elsewhere is asked for. */
const DECLARES = /\/src\/(?:shared\/providers|main\/providers\/[^/]+)\//

/** The members of each `…Capabilities` interface in `domain` that no file outside a provider's own reads. */
function unreadCapabilities(program: ts.Program, domain: string): string[] {
  const checker = program.getTypeChecker()
  const unread = new Map<ts.Symbol, string>()
  const source = program.getSourceFile(domain)
  if (source === undefined) throw new Error(`${domain} is not in the program`)
  source.forEachChild((node) => {
    if (!ts.isInterfaceDeclaration(node) || !node.name.text.endsWith('Capabilities')) return
    for (const member of node.members) {
      const symbol = member.name === undefined ? undefined : checker.getSymbolAtLocation(member.name)
      if (symbol !== undefined) unread.set(symbol, `${node.name.text}.${symbol.name}`)
    }
  })
  // Asking for a symbol type-checks what is around it, so only a name that could be one is asked about.
  const names = new Set([...unread.keys()].map((s) => s.name))
  const visit = (node: ts.Node): void => {
    const read = ts.isPropertyAccessExpression(node)
      ? names.has(node.name.text) ? checker.getSymbolAtLocation(node.name) : undefined
      : ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && names.has((node.propertyName ?? node.name).getText())
        ? checker.getPropertyOfType(checker.getTypeAtLocation(node.parent), (node.propertyName ?? node.name).getText())
        : undefined
    if (read !== undefined) unread.delete(read)
    node.forEachChild(visit)
  }
  for (const file of program.getSourceFiles()) if (!file.isDeclarationFile && !DECLARES.test(file.fileName)) visit(file)
  return [...unread.values()]
}

describe('provider capabilities', () => {
  it('are each read by the code they are meant to stop', () => {
    const main = filesOf('config/tsconfig.node.json')
    const renderer = filesOf('tsconfig.json')
    const program = ts.createProgram([...new Set([...main.files, ...renderer.files])], { ...renderer.options, noEmit: true })
    expect(unreadCapabilities(program, DOMAIN), 'read it where it should stop something, or delete it').toEqual([])
  }, 60_000)

  it('finds one that nothing reads, or only the provider itself', () => {
    const file = '/x/provider.ts'
    const own = '/x/src/main/providers/agy/launch.ts'
    const text = 'export interface SessionCapabilities { move: boolean; list: boolean; fork: boolean; load: boolean }\n'
      + 'export const ask = (s: SessionCapabilities): boolean => { const { load } = s; return s.fork && load }'
    const ownText = "import type { SessionCapabilities } from '../../../../provider'\nexport const lists = (s: SessionCapabilities): boolean => s.list"
    const texts = new Map([[file, text], [own, ownText]])
    const host = ts.createCompilerHost({})
    const program = ts.createProgram([file, own], { noLib: true }, {
      ...host, fileExists: (name) => texts.has(name), readFile: (name) => texts.get(name),
      getSourceFile: (name, target) => { const at = texts.get(name); return at === undefined ? undefined : ts.createSourceFile(name, at, target, true) },
    })
    expect(unreadCapabilities(program, file)).toEqual(['SessionCapabilities.move', 'SessionCapabilities.list'])
  })
})
