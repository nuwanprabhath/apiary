import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { read, walk } from './allowlist'

/**
 * Apiary's helpers (residents' tools, digests, the history scan, the Slack desk, the messages Regent
 * sent, proactive signals, the pets' lines) reach a session of an agent only when the person allows
 * it. Each site names where a session is read or passed on (`reads`) and the question that must
 * stand before it in the same function (`asks`).
 */
interface Site {
  file: string
  reads: string
  asks: string
}

const TOOLS = 'src/main/app/residentsContainer.ts'
const SITES: Site[] = [
  { file: TOOLS, reads: 'o.session(id)', asks: 'sees(' },
  { file: TOOLS, reads: 'o.sessionsStarting(start)', asks: 'o.sessionsStarting(start).filter(' },
  { file: TOOLS, reads: 'knowledge.find(query, limit)', asks: 'knowledge.find(query, limit)).filter(' },
  { file: TOOLS, reads: 'knowledge.topics(id)', asks: 'sees(id)' },
  { file: TOOLS, reads: 'knowledge.read(id, options)', asks: 'sees(id)' },
  { file: TOOLS, reads: 'knowledge.jobs?.(id)', asks: 'sees(id)' },
  { file: TOOLS, reads: 'knowledge.resumeFacts?.(id)', asks: 'sees(id)' },
  { file: 'src/main/residents/mcp/tools.ts', reads: 'if (tabs.length === 0)', asks: 'deps.providers?.mayRead(t.provider)' },
  { file: 'src/main/knowledge/digester.ts', reads: 'await readWindows(', asks: 'this.deps.mayRead(' },
  { file: 'src/main/knowledge/digester.ts', reads: 'await this.digestWindow(', asks: 'this.deps.mayRead(' },
  { file: 'src/main/proactive/historyScan.ts', reads: 'deps.knowledge.topics(', asks: 'deps.mayRead?.(' },
  { file: 'src/main/proactive/engine.ts', reads: "await this.wakeWith({ kind: 'signals'", asks: 'readableBy(this.d.mayRead)' },
  { file: 'src/main/app/proactiveContainer.ts', reads: 'feed.hear(state)', asks: 'mayRead(state.sessionId)' },
  { file: 'src/main/desk/slackDesk.ts', reads: 'watches.heard(e.sessionId)', asks: 'parts.reading.may(e.sessionId)' },
  { file: 'src/main/desk/memoryDesk.ts', reads: 'const what = kill.owner.kind', asks: 'parts.reading.may(kill.owner.ref)' },
  { file: 'src/main/desk/deskControls.ts', reads: 'driver.watched().filter(', asks: 'driver.watched().filter((id) => reading.may(id))' },
  { file: 'src/main/desk/deskControls.ts', reads: 't.sessions.filter(', asks: 't.sessions.filter((id) => reading.may(id))' },
  { file: 'src/main/desk/sentMessages.ts', reads: 'await this.takenInBy(sessionId)', asks: 'this.deps.mayRead(' },
  { file: 'src/main/desk/sentMessages.ts', reads: 'await this.lookAt(sessionId', asks: 'this.deps.mayRead(' },
  { file: 'src/renderer/features/pets/usePetBrain.ts', reads: 'const ctx: VoiceContext', asks: 'helpersReadFreely(t.provider)' },
  { file: 'src/renderer/state/petsStore.ts', reads: "t.status === 'running'", asks: "t.status === 'running' && helpersReadFreely(t.provider)" },
]

/** Calls that hand a session's text or summaries to a caller. A new one in a helper is a new site. */
const READS = /(?:knowledge\.(?:topics|topicsOf|read)|deps\.transcript|readWindows)\(/

/** Files whose reads are answered through a dependency a site above has already scoped. */
const THROUGH_SCOPED_DEPS = new Map([
  ['src/main/residents/mcp/tools.ts', 'the tools read through the scoped deps residentsContainer builds'],
  ['src/main/knowledge/knowledgeService.ts', 'the index itself; residents reach it through scopeToAccount'],
])

function isFunction(n: ts.Node): boolean {
  return ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)
}

/** The innermost function holding the offset, cut there. */
function before(file: string, text: string, at: number): string {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  let inner: ts.Node = source
  const visit = (n: ts.Node): void => {
    if (at < n.getStart() || at >= n.getEnd()) return
    if (isFunction(n)) inner = n
    ts.forEachChild(n, visit)
  }
  ts.forEachChild(source, visit)
  return text.slice(inner.getStart(), at)
}

/** What is wrong with a site, or null. A question written as a filter of what is read ends past it. */
function problem({ file, reads, asks }: Site, text: string): string | null {
  const at = text.indexOf(reads)
  if (at < 0) return `${file} no longer contains \`${reads}\`; update SITES`
  const upTo = asks.startsWith(reads) ? text.slice(0, at + asks.length) : before(file, text, at)
  return upTo.includes(asks) ? null : `\`${reads}\` in ${file} runs without \`${asks}\` before it`
}

describe('no helper reads a session without asking', () => {
  it('every read is preceded by the question', () => {
    expect(SITES.map((s) => problem(s, read(s.file))).filter((p) => p !== null)).toEqual([])
  })

  it('every read in a helper is a site', () => {
    const helpers = walk(['src/main/residents/mcp', 'src/main/desk', 'src/main/knowledge', 'src/main/proactive'], ['.ts'])
    const listed = new Set(SITES.map((s) => s.file))
    const unlisted = helpers.filter((file) => READS.test(read(file)) && !listed.has(file) && !THROUGH_SCOPED_DEPS.has(file))
    expect(unlisted).toEqual([])
  })

  it('the container hands each helper the question', () => {
    const container = read('src/main/app/container.ts')
    for (const handed of ['mayRead: (id) => helpers.may(id)', 'mayRead: reading.may', 'reading']) expect(container).toContain(handed)
    expect(read('src/main/app/backgroundWork.ts')).toContain('reading: container.reading')
  })

  it('notices a question that was removed', () => {
    const site = SITES.find((s) => s.reads === 'deps.knowledge.topics(')
    if (site === undefined) throw new Error('site missing')
    const original = read(site.file)
    const edited = original.replace('deps.mayRead?.(', 'deps.other?.(')
    expect(edited).not.toBe(original)
    expect(problem(site, edited)).toContain('runs without')
  })
})
