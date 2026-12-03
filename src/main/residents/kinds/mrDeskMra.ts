import type { BlockedCommand } from './cliTools'

/**
 * What the MR desk's claude may never run, and what it uses instead. The disallowed tools and the
 * prompt's "blocked" lines are both made from this one table, so a block always explains itself.
 */
export const MR_DESK_BLOCKED: readonly BlockedCommand[] = [
  { tool: 'Bash(glab mr approve:*)', command: 'glab mr approve', instead: 'the `approve_mr` tool' },
  {
    tool: 'Bash(glab mr note:*)', command: 'glab mr note',
    instead: '`mra draft add` for a draft only the user sees, or the `request_user_action` tool for a reply',
  },
  { tool: 'Bash(glab mr merge:*)', command: 'glab mr merge', instead: 'nothing: never merge' },
  { tool: 'Bash(glab mr close:*)', command: 'glab mr close', instead: 'nothing: never close an MR' },
  { tool: 'Bash(glab api:*)', command: 'glab api', instead: '`mra api <path>` (GET only)' },
  { tool: 'Bash(git push:*)', command: 'git push', instead: 'nothing: never push' },
  { tool: 'Bash(mra erase:*)', command: 'mra erase', instead: 'nothing: only the user erases, with "Erase stored data" on your card in Settings → Residents' },
]

export const MR_DESK_DISALLOWED: readonly string[] = MR_DESK_BLOCKED.map((b) => b.tool)
