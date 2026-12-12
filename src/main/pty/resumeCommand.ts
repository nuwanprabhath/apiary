import { isChatModel } from '@shared/domain/chat'
import { UUID_RE } from '@shared/domain/ids'
import { PLAYBOOKS_SERVER } from '@shared/playbooks/followingHeader'
import { shellQuote } from '../exec/shellQuote'

/** What a launch adds when the session's project has playbooks: the 0600 MCP config Apiary wrote (`playbooks/playbookLaunch.ts`). */
export interface LaunchExtra { mcpConfigPath: string }

/** What a launch site asks before it starts a `claude`: `PlaybookLaunch.prepare`, null when no playbooks apply. */
export interface LaunchPlaybooks {
  prepare(cwd: string, sessionKey: string): Promise<LaunchExtra | null>
}

/** The line appended to Claude's system prompt in a session that has playbooks. */
export const PLAYBOOK_PROMPT = 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook\'s "when" describes, call following before doing it.'

const PLAYBOOK_ALLOWED_TOOLS = ['playbooks', 'playbook', 'following'].map((t) => `mcp__${PLAYBOOKS_SERVER}__${t}`).join(',')

/**
 * The playbook flags, or nothing: fixed text plus two quoted values Apiary made (the config's path
 * and the prompt above), so no user text reaches the shell. The token is in the file, never here.
 */
function playbookFlags(extra: LaunchExtra | undefined): string {
  if (extra === undefined) return ''
  return ` --mcp-config ${shellQuote(extra.mcpConfigPath)} --allowedTools ${PLAYBOOK_ALLOWED_TOOLS} --append-system-prompt ${shellQuote(PLAYBOOK_PROMPT)}`
}

/**
 * Builds the payload passed to `$SHELL -l -c`. The session id is validated as a
 * UUID rather than escaped, so nothing user-controlled can reach the shell.
 */
export function buildResumeCommand(
  sessionId: string,
  opts: { fork?: boolean; claudeBin?: string } = {},
  extra?: LaunchExtra,
): string {
  if (!UUID_RE.test(sessionId)) throw new Error(`Invalid session id: ${sessionId}`)
  const bin = opts.claudeBin ? shellQuote(opts.claudeBin) : 'claude'
  const fork = opts.fork ? ' --fork-session' : ''
  return `exec ${bin} --resume ${sessionId}${fork}${playbookFlags(extra)}`
}

/**
 * Builds the payload passed to `$SHELL -l -c` for starting a brand-new session (no
 * `--resume`). Shares the same `claudeBin` quoting as `buildResumeCommand` so the setting is
 * honoured identically on both paths.
 */
export function buildNewSessionCommand(opts: { claudeBin?: string } = {}, extra?: LaunchExtra): string {
  const bin = opts.claudeBin ? shellQuote(opts.claudeBin) : 'claude'
  return `exec ${bin}${playbookFlags(extra)}`
}

/**
 * Builds the `$SHELL -l -c` payload for a session in chat mode (`main/chat/`): the same `claude
 * --resume`, speaking JSON lines on stdin/stdout the way the VS Code extension's Agent SDK runs it.
 * The session id is validated as a UUID, and the model and permission mode come from fixed lists,
 * so nothing user-controlled reaches the shell.
 */
export function buildChatCommand(
  sessionId: string,
  opts: { claudeBin?: string; model?: string; permissionMode?: string; effort?: string; fresh?: true; disallowedTools?: readonly string[] } = {},
  extra?: LaunchExtra,
): string {
  if (!UUID_RE.test(sessionId)) throw new Error(`Invalid session id: ${sessionId}`)
  const SAFE = /^[a-zA-Z][a-zA-Z0-9.-]{0,63}$/
  const bin = opts.claudeBin ? shellQuote(opts.claudeBin) : 'claude'
  const flags = [
    '--output-format stream-json', '--verbose', '--input-format stream-json',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool stdio',
  ]
  if (opts.model !== undefined && opts.model !== 'default') {
    // Quoted as well as checked: a model id can carry `[1m]`, which a shell would glob.
    const model: string = opts.model
    if (!isChatModel(model)) throw new Error(`Invalid model: ${String(model)}`)
    flags.push(`--model ${shellQuote(model)}`)
  }
  if (opts.effort !== undefined) {
    if (!SAFE.test(opts.effort)) throw new Error(`Invalid effort: ${opts.effort}`)
    flags.push(`--effort ${opts.effort}`)
  }
  if (opts.permissionMode !== undefined) {
    if (!SAFE.test(opts.permissionMode)) throw new Error(`Invalid permission mode: ${opts.permissionMode}`)
    flags.push(`--permission-mode ${opts.permissionMode}`)
  }
  if (opts.disallowedTools !== undefined && opts.disallowedTools.length > 0) {
    flags.push(`--disallowedTools ${opts.disallowedTools.map(shellQuote).join(' ')}`)
  }
  // `fresh` starts a session that does not exist yet under this id.
  return `exec ${bin} ${flags.join(' ')}${playbookFlags(extra)} ${opts.fresh === true ? '--session-id' : '--resume'} ${sessionId}`
}
