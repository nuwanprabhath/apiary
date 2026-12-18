// Claude Code PreToolUse hook. It only ever takes permission away: a deny prints a decision, and
// everything else prints nothing, so Claude Code's own permission flow decides. In a proactive turn
// only Apiary's tools and reads may run; in every turn but the person's own (user, slack) a GitLab
// write or a push in the shell is refused, so the person's own request keeps its permission prompt.
// A proactive turn opened by another session's message may answer that session with SendMessage
// (peer-reply.mjs). Any error here denies. Mirrors hookDecision in src/shared/turnGuard.ts (a test runs both).
import { readFileSync } from 'node:fs'
import { bashWrite } from './bash-guard.mjs'
import { repliesToPeer, turnPeer } from './peer-reply.mjs'

const KNOWN = new Set(['user', 'slack', 'note', 'cycle', 'own', 'proactive', 'investigation'])
const OWN = new Set(['user', 'slack'])
const allowedInProactive = (t) => t.startsWith('mcp__apiary__') || t === 'Read' || t === 'Grep' || t === 'Glob' || t === 'ToolSearch'

function originOf(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')).origin } catch (e) { return e && e.code === 'ENOENT' ? null : 'unreadable' }
}

function reasonToDeny() {
  const origin = originOf(process.argv[2])
  const input = JSON.parse(readFileSync(0, 'utf8'))
  const tool = String(input.tool_name ?? '')
  if (origin === null) return 'The turn origin file is missing, so the turn guard refuses.'
  const eff = KNOWN.has(origin) ? origin : 'proactive'
  const reply = tool === 'SendMessage' && eff === 'proactive' && repliesToPeer(turnPeer(input.transcript_path), input.tool_input && input.tool_input.to)
  if (eff === 'proactive' && !allowedInProactive(tool) && !reply) return 'Proactive turns act only through Apiary tools: use offer, gitlab_read or the session tools. SendMessage may only answer the session whose message opened this turn.'
  if (tool === 'Bash' && !OWN.has(eff)) {
    const command = input.tool_input && typeof input.tool_input.command === 'string' ? input.tool_input.command : ''
    const found = bashWrite(command)
    if (found !== null) return `Blocked: ${found}. Writes to GitLab and pushes go through the user, not this shell.`
  }
  return null
}

let reason
try { reason = reasonToDeny() } catch (e) { reason = `The turn guard failed (${e instanceof Error ? e.message : 'unknown'}), so it refuses.` }
if (reason !== null) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }))
}
