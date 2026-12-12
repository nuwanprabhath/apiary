// Claude Code PreToolUse hook: in a proactive turn only Apiary's tools and reads may run.
// Mirrors hookDecision in src/shared/turnGuard.ts; tests/unit/proactive/turnGuard.test.ts runs both.
import { readFileSync } from 'node:fs'
const KNOWN = new Set(['user', 'slack', 'note', 'cycle', 'own', 'proactive'])
const allowedInProactive = (t) => t.startsWith('mcp__apiary__') || t === 'Read' || t === 'Grep' || t === 'Glob'
function originOf(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')).origin } catch (e) { return e && e.code === 'ENOENT' ? null : 'unreadable' }
}
const origin = originOf(process.argv[2])
const input = JSON.parse(readFileSync(0, 'utf8'))
const tool = String(input.tool_name ?? '')
const eff = origin === null ? null : KNOWN.has(origin) ? origin : 'proactive'
const deny = eff === 'proactive' && !allowedInProactive(tool)
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: deny ? 'deny' : 'allow', permissionDecisionReason: deny ? 'Proactive turns act only through Apiary tools: use offer, gitlab_read or the session tools.' : '' } }))
