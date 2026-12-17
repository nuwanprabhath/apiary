const KNOWN = new Set(['user', 'slack', 'note', 'cycle', 'own', 'proactive', 'investigation'])
const proactiveAllowed = (tool: string): boolean => tool.startsWith('mcp__apiary__') || tool === 'Read' || tool === 'Grep' || tool === 'Glob' || tool === 'ToolSearch'

/**
 * Whether a tool may run, given the origin text in a resident's `turn.json` (null when the file is
 * missing). A proactive turn, or an origin nobody knows, acts only through Apiary's own tools and
 * reads. The hook is installed only where the file is always written, so a missing file denies.
 * `investigation` is what an investigation session's guard writes: every tool, with the Bash write
 * check. The hook (`resources/residents/regent/turn-guard.mjs`) repeats this logic, a test runs
 * both, and it adds that check for every origin but the person's own (`user`, `slack`).
 */
export function hookDecision(origin: string | null, toolName: string): 'allow' | 'deny' {
  if (origin === null) return 'deny'
  const effective = KNOWN.has(origin) ? origin : 'proactive'
  return effective !== 'proactive' || proactiveAllowed(toolName) ? 'allow' : 'deny'
}
