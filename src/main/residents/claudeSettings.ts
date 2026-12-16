import { shellQuote } from '../exec/shellQuote'

/**
 * A UserPromptSubmit hook that adds the user's local clock to every turn (`clock-hook.mjs`). A failure only loses the
 * clock, so it never blocks the turn.
 */
function clockHooks(clockHook: string | undefined, nodeBin = 'node'): Record<string, unknown> {
  if (clockHook === undefined) return {}
  const node = nodeBin === 'node' ? 'node' : shellQuote(nodeBin)
  return { UserPromptSubmit: [{ hooks: [{ type: 'command', command: `${node} ${shellQuote(clockHook)} || true` }] }] }
}

/** The settings file a kind with `pathFirst` writes in its space and its claude gets with `--settings`. */
export const CLAUDE_SETTINGS_FILE = 'claude-settings.json'

/**
 * Claude Code settings whose SessionStart hook puts `dir` first on the Bash tool's PATH. The Bash
 * tool runs in a snapshot of the user's login shell, whose profile may prepend its own folders
 * (`~/.local/bin` holding another `mra`); `$CLAUDE_ENV_FILE` is sourced after that snapshot, before
 * every command, so an export written there wins.
 */
export function pathFirstSettings(dir: string, clockHook?: string): unknown {
  const exportLine = `export PATH=${shellQuote(dir)}:"$PATH"`
  return {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: `printf '%s\\n' ${shellQuote(exportLine)} >> "$CLAUDE_ENV_FILE"` }] }],
      ...clockHooks(clockHook),
    },
  }
}

/**
 * Claude Code settings whose PreToolUse hook runs the kind's turn guard before every tool: it reads
 * `<space>/turn.json` (what started the turn) and refuses what a proactive turn may not do. `nodeBin`
 * is the absolute `node` the login shell found (`NodeProbe`); a bare `node` relies on Claude Code's PATH.
 */
export function turnGuardSettings(spaceDir: string, hookPath: string, nodeBin = 'node', clockHook?: string): unknown {
  // Claude Code runs the tool after any exit but 2, so a missing `node` (127) or a crash (1) must become 2.
  const node = nodeBin === 'node' ? 'node' : shellQuote(nodeBin)
  const command = `${node} ${shellQuote(hookPath)} ${shellQuote(`${spaceDir}/turn.json`)} || exit 2`
  return { hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command }] }], ...clockHooks(clockHook, nodeBin) } }
}
