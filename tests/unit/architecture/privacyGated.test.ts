import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { PRIVACY_FEATURES, type PrivacyFeature } from '@shared/domain/privacy'
import { PROVIDERS } from '@shared/providers'
import { judge, loadAllow, read, staleReport, walk } from './allowlist'

/**
 * Automatic processing that sends data off the machine (a digest window, a resident's scheduled
 * cycle, the Slack poll, a `glab` lookup, Linux's dictionary download) starts only after
 * `PrivacyGate.allows(feature)`. Each site names the call that starts the processing (`start`) and
 * the check that must stand before it in the same function (`gate`).
 */
interface Site {
  id: string
  file: string
  feature: PrivacyFeature
  start: string
  gate: string
}

const SITES: Site[] = [
  { id: 'digest window', file: 'src/main/knowledge/digester.ts', feature: 'backgroundDigest', start: 'this.digestWindow(', gate: 'this.mayProceed()' },
  { id: 'digest pause loop', file: 'src/main/knowledge/digester.ts', feature: 'backgroundDigest', start: 'await this.wait(PAUSE_RECHECK_MS)', gate: 'this.gateOpen()' },
  { id: 'digest resume', file: 'src/main/residents/residentDigest.ts', feature: 'backgroundDigest', start: 'this.job.resume(', gate: '!this.allowed()' },
  { id: 'resident cycle', file: 'src/main/residents/residentService.ts', feature: 'residentCycles', start: 'this.sendTurn(r.config.id, cycle.prompt', gate: "this.allows('residentCycles')" },
  { id: 'slack poll', file: 'src/main/slack/slackBridge.ts', feature: 'slackBridge', start: 'this.timer = setTimeout(', gate: 'this.allowed()' },
  { id: 'glab lookup', file: 'src/main/plugins/gitlabMr.ts', feature: 'gitlabLookups', start: 'await exec(', gate: 'lookupsAllowed(options.allowed)' },
  { id: 'history scan', file: 'src/main/proactive/historyScan.ts', feature: 'backgroundDigest', start: 'deps.runner.run(', gate: 'deps.allows()' },
  { id: 'proactive wake', file: 'src/main/proactive/engine.ts', feature: 'proactiveRegent', start: 'await this.d.wake(', gate: "this.d.allows('proactiveRegent')" },
  { id: 'proactive slack', file: 'src/main/proactive/engine.ts', feature: 'proactiveSlack', start: 'await this.d.deliver.slack(', gate: "this.d.allows('proactiveSlack')" },
  { id: 'pipeline poll', file: 'src/main/proactive/watchers/pipelines.ts', feature: 'gitlabWatching', start: 'await this.d.queue.pipelines(', gate: 'this.d.allowed()' },
  { id: 'presence probe', file: 'src/main/app/proactiveProbes.ts', feature: 'presenceDetection', start: 'powerMonitor.getSystemIdleTime()', gate: "gate.allows('presenceDetection')" },
  { id: 'action log', file: 'src/main/proactive/actionLog.ts', feature: 'learningFromActions', start: 'this.store.updateActions(', gate: 'this.allowed()' },
  { id: 'helpers reading Antigravity', file: 'src/main/providers/helperAccess.ts', feature: 'helpersReadAntigravity', start: 'return consented', gate: 'deps.gate.allows(helpersRead)' },
  { id: 'helpers reading Codex', file: 'src/main/providers/helperAccess.ts', feature: 'helpersReadCodex', start: 'return consented', gate: 'deps.gate.allows(helpersRead)' },
  { id: 'helpers reading OpenCode', file: 'src/main/providers/helperAccess.ts', feature: 'helpersReadOpenCode', start: 'return consented', gate: 'deps.gate.allows(helpersRead)' },
  { id: 'usage meter', file: 'src/main/statusBar/claudeUsage/usageCommand.ts', feature: 'claudeUsage', start: 'await exec(', gate: 'deps.allowed()' },
  { id: 'linux dictionaries', file: 'src/main/spelling/spellingService.ts', feature: 'spellDictionaries', start: 'setSpellCheckerLanguages([resolved])', gate: 'this.held()' },
]

function isFunction(n: ts.Node): boolean {
  return ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)
}

/** What is wrong with a site, or null. The gate must stand in the function that holds the start, before it. */
function problem(site: Site, text: string): string | null {
  const at = text.indexOf(site.start)
  if (at < 0) return `${site.id}: ${site.file} no longer contains \`${site.start}\`; update SITES`
  const source = ts.createSourceFile(site.file, text, ts.ScriptTarget.Latest, true)
  let inner: ts.Node = source
  const visit = (n: ts.Node): void => {
    if (at >= n.getStart() && at < n.getEnd()) {
      if (isFunction(n)) inner = n
      ts.forEachChild(n, visit)
    }
  }
  visit(source)
  const before = text.slice(inner.getStart(), at)
  return before.includes(site.gate) ? null : `${site.id}: \`${site.start}\` in ${site.file} runs without \`${site.gate}\` before it in the same function`
}

describe('automatic processing that leaves the machine is behind the privacy gate', () => {
  const allow = loadAllow('privacyGated.allow.json')

  it('every start site is preceded by its gate check', () => {
    const found = SITES.map((s) => problem(s, read(s.file))).filter((p): p is string => p !== null)
    const verdict = judge(found, allow)
    expect([...verdict.unlisted, ...staleReport('privacyGated.allow.json', verdict.stale)]).toEqual([])
  })

  it('every privacy feature has a start site, so a new one cannot ship ungated', () => {
    const covered = new Set(SITES.map((s) => s.feature))
    expect(PRIVACY_FEATURES.filter((f) => !covered.has(f))).toEqual([])
  })

  it('every privacy feature is asked of the gate somewhere in main', () => {
    const main = walk(['src/main'], ['.ts']).map(read).join('\n')
    // Asked for by the name the agents' descriptors give: a helper's read, and a meter.
    const readers = { 'src/main/providers/helperAccess.ts': 'gate.allows(helpersRead)', 'src/main/app/meters.ts': 'gate.allows(consent)' }
    for (const [file, ask] of Object.entries(readers)) expect(read(file)).toContain(ask)
    const named = new Set(Object.values(PROVIDERS).flatMap(({ helpersRead, fields }) => [helpersRead, ...fields.map((f) => (f.kind === 'meter' ? f.consent : null))]))
    expect(PRIVACY_FEATURES.filter((f) => !named.has(f) && !main.includes(`allows('${f}')`))).toEqual([])
  })

  it('notices a gate check that was removed', () => {
    const site = SITES.find((s) => s.id === 'slack poll')
    if (site === undefined) throw new Error('site missing')
    const original = read(site.file)
    const edited = original.replace('if (!this.allowed()) return\n    this.timer = setTimeout(', 'this.timer = setTimeout(')
    expect(edited).not.toBe(original)
    expect(problem(site, edited)).toContain('runs without')
  })
})
