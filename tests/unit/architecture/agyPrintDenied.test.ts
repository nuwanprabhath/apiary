import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ts from 'typescript'
import { ROOT, walk } from './allowlist'

/**
 * Prevents: `agy -p` (`--print`), which runs a whole turn unattended, started with its own modes and
 * permissions. Such a start must say `agentMode: ""` and pass deny rules through `--settings`, in the
 * function that makes it.
 */
const PRINT = new Set(['-p', '--print'])
const AGY = /agy|antigravity/i

/** The outermost function a node sits in, or the whole file for a top-level statement. */
function enclosing(node: ts.Node): ts.Node {
  let found: ts.Node | null = null
  let at: ts.Node = node
  while (!ts.isSourceFile(at)) {
    if (ts.isFunctionLike(at)) found = at
    at = at.parent
  }
  return found ?? at
}

/** The program named beside an argument list, as in `exec('ps', ['-p', pid])`. */
function programBeside(array: ts.ArrayLiteralExpression): string | null {
  const call = array.parent
  if (!ts.isCallExpression(call)) return null
  const first = call.arguments[0]
  return first !== undefined && ts.isStringLiteralLike(first) ? first.text : null
}

function startsPrint(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
    if (/\bagy\b[^\n]*\s(-p|--print)\b/.test(node.text)) return true
    if (!PRINT.has(node.text) || !ts.isArrayLiteralExpression(node.parent)) return false
    const program = programBeside(node.parent)
    return program === null || AGY.test(program)
  }
  return false
}

export function unguardedPrints(file: string, source: string): string[] {
  // Parsing every file takes longer than a test may. Only one with the flag in it can start anything with it,
  // and a finding needs agy named in the file's path or in the source around the start.
  if (!/(^|[^\w-])(-p|--print)($|[^\w-])/m.test(source)) return []
  if (!AGY.test(file) && !AGY.test(source)) return []
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (startsPrint(node)) {
      const around = enclosing(node).getText(tree)
      const agy = AGY.test(file) || AGY.test(around)
      const guarded = /agentMode:\s*(''|"")/.test(around) && around.includes('--settings') && /deny/i.test(around)
      if (agy && !guarded) out.push(`${file}:${String(tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1)}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return out
}

const SELF = 'tests/unit/architecture/agyPrintDenied.test.ts'

/**
 * Each file with its source, several reads in flight at once. An on-access virus scanner answers
 * every open, so one read at a time spends the test waiting in its queue behind other processes.
 */
async function sources(files: string[]): Promise<Array<[rel: string, source: string]>> {
  const out: Array<[string, string]> = []
  for (let i = 0; i < files.length; i += 64) {
    const batch = files.slice(i, i + 64)
    out.push(...await Promise.all(batch.map(async (rel): Promise<[string, string]> => [rel, await readFile(join(ROOT, rel), 'utf8')])))
  }
  return out
}

describe('agy is never run with -p unguarded', () => {
  it('finds none in the code or the tests', async () => {
    const files = walk(['src', 'tests'], ['.ts', '.tsx', '.mjs'], (rel) => rel === SELF)
    expect(files).toContain('src/main/providers/acp/acpProcess.ts')
    const found = (await sources(files)).flatMap(([rel, source]) => unguardedPrints(rel, source))
    expect(found.map((at) => `${at} starts agy with -p: pass agentMode: "" and deny rules through --settings in the same function`)).toEqual([])
  })

  it.each([
    ["function a() { exec('agy', ['-p', 'hi']) }"],
    ["const run = () => spawn({ bin: 'agy', flags: ['--print'] })"],
    ["function a() { shell(`agy --model x -p ${prompt}`) }"],
    ["function a(binary) { const agyArgs = ['-p']; return agyArgs }"],
    ["function a() { exec('agy', ['-p', '--settings', denyFile]) }"],
    ["function a() { start({ agentMode: '' }); exec('agy', ['-p']) }"],
  ])('fires on %s', (source) => {
    expect(unguardedPrints('src/x.ts', source)).toEqual(['src/x.ts:1'])
  })

  it.each([
    ["function a() { write({ agentMode: '', deny: [] }); exec('agy', ['-p', '--settings', file]) }"],
    ["function agyHeld(exec) { return exec('ps', ['-p', pid]) }"],
    ["function a() { exec('claude', ['-p', 'hi']) }"],
  ])('allows %s', (source) => {
    expect(unguardedPrints('src/x.ts', source)).toEqual([])
  })
})
