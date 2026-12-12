const KNOWN = new Set(['user', 'slack', 'note', 'cycle', 'own', 'proactive'])
const proactiveAllowed = (tool: string): boolean => tool.startsWith('mcp__apiary__') || tool === 'Read' || tool === 'Grep' || tool === 'Glob'

/**
 * Whether a tool may run, given the origin text in a resident's `turn.json` (null when the file is
 * missing). A proactive turn, or an origin nobody knows, acts only through Apiary's own tools and
 * reads. `resources/residents/regent/turn-guard.mjs` repeats this logic; a test runs both.
 */
export function hookDecision(origin: string | null, toolName: string): 'allow' | 'deny' {
  if (origin === null) return 'allow'
  const effective = KNOWN.has(origin) ? origin : 'proactive'
  return effective !== 'proactive' || proactiveAllowed(toolName) ? 'allow' : 'deny'
}

/** CI and merge-request writes Regent's claude is refused in every permission mode. */
export const REGENT_DISALLOWED: readonly string[] = [
  'Bash(glab ci retry:*)', 'Bash(glab ci cancel:*)', 'Bash(glab ci run:*)', 'Bash(glab ci delete:*)', 'Bash(glab ci trigger:*)',
  'Bash(glab mr merge:*)', 'Bash(glab mr approve:*)', 'Bash(glab mr note:*)', 'Bash(glab mr close:*)',
  'Bash(glab api -X:*)', 'Bash(glab api --method:*)', 'Bash(git push:*)',
]
