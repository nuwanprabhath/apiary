import { claudeModelArg, CLAUDE_EFFORTS } from '@shared/domain/chat'
import { isRecord } from '@shared/guards'
import { UUID_RE } from '@shared/domain/ids'
import { PLAYBOOKS_SERVER } from '@shared/playbooks/followingHeader'
import { shellQuote } from '../exec/shellQuote'

/** What every launch adds: the 0600 MCP config Apiary wrote (`playbooks/playbookLaunch.ts`); `playbooks` is whether the session's project has playbooks too. */
export interface LaunchExtra { mcpConfigPath: string; playbooks: boolean }

/** What a launch site asks before it starts a `claude`: `PlaybookLaunch.prepare`, null when no playbooks apply. */
export interface LaunchPlaybooks {
  prepare(cwd: string, sessionKey: string): Promise<LaunchExtra | null>
}

/**
 * What a session launches with every time, fresh or resumed, whatever started it (an investigation):
 * tools it may not use, extra environment, and a Claude Code settings file (a PreToolUse hook) passed
 * with `--settings`.
 */
export interface LaunchPolicy { disallowedTools: readonly string[]; env: Record<string, string>; settingsFile: string }

/** A policy as Claude spells it. Throws for one it cannot read: a restriction is never dropped. */
export function claudePolicy(policy: object): LaunchPolicy {
  const { disallowedTools, env, settingsFile } = policy as Partial<LaunchPolicy>
  const named = Array.isArray(disallowedTools) && disallowedTools.every((tool) => typeof tool === 'string')
  if (!named || !isRecord(env) || Object.values(env).some((value) => typeof value !== 'string') || typeof settingsFile !== 'string' || settingsFile === '') {
    throw new Error("Claude cannot be held to this session's restrictions, so it is not started")
  }
  return { disallowedTools, env, settingsFile }
}

/** The permission mode a restricted session runs in: `default`, which asks, for every mode but the one that changes nothing. */
const restrictedMode = (mode: string | undefined): string => (mode === 'plan' ? mode : 'default')

/** The flags a policy adds; every value is a constant or a path Apiary made, quoted. */
function policyFlags(policy: LaunchPolicy): string[] {
  return [
    ...(policy.disallowedTools.length > 0 ? [`--disallowedTools ${policy.disallowedTools.map(shellQuote).join(' ')}`] : []),
    `--settings ${shellQuote(policy.settingsFile)}`,
  ]
}

/** The line appended to Claude's system prompt in a session that has playbooks. */
export const PLAYBOOK_PROMPT = 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook\'s "when" describes, call following before doing it.'

/** The line appended to Claude's system prompt in every session Apiary starts. */
export const ESCALATE_PROMPT = 'To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don\'t message the owner on Slack yourself unless they asked you to.'

const toolNames = (names: string[]): string => names.map((t) => `mcp__${PLAYBOOKS_SERVER}__${t}`).join(',')

/**
 * The playbook flags, or nothing: fixed text plus two quoted values Apiary made (the config's path
 * and the prompt above), so no user text reaches the shell. The token is in the file, never here.
 */
function playbookFlags(extra: LaunchExtra | undefined): string {
  if (extra === undefined) return ''
  const tools = toolNames(extra.playbooks ? ['playbooks', 'playbook', 'following', 'escalate_to_regent'] : ['escalate_to_regent'])
  const prompt = extra.playbooks ? `${PLAYBOOK_PROMPT} ${ESCALATE_PROMPT}` : ESCALATE_PROMPT
  return ` --mcp-config ${shellQuote(extra.mcpConfigPath)} --allowedTools ${tools} --append-system-prompt ${shellQuote(prompt)}`
}

/**
 * Builds the payload passed to `$SHELL -l -c`. The session id is validated as a
 * UUID rather than escaped, so nothing user-controlled can reach the shell.
 */
export function buildResumeCommand(
  sessionId: string,
  opts: { fork?: boolean; claudeBin?: string; policy?: LaunchPolicy } = {},
  extra?: LaunchExtra,
): string {
  if (!UUID_RE.test(sessionId)) throw new Error(`Invalid session id: ${sessionId}`)
  const bin = opts.claudeBin ? shellQuote(opts.claudeBin) : 'claude'
  const fork = opts.fork ? ' --fork-session' : ''
  // A terminal cannot read the user's default mode, so a restricted one always starts in `default`.
  const restricted = opts.policy === undefined ? '' : ` --permission-mode ${restrictedMode(undefined)} ${policyFlags(opts.policy).join(' ')}`
  return `exec ${bin} --resume ${sessionId}${fork}${restricted}${playbookFlags(extra)}`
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
  opts: { claudeBin?: string; model?: string; permissionMode?: string; effort?: string; fresh?: true; forkOf?: string; policy?: LaunchPolicy } = {},
  extra?: LaunchExtra,
): string {
  for (const id of [sessionId, opts.forkOf]) if (id !== undefined && !UUID_RE.test(id)) throw new Error(`Invalid session id: ${id}`)
  const SAFE = /^[a-zA-Z][a-zA-Z0-9.-]{0,63}$/
  const bin = opts.claudeBin ? shellQuote(opts.claudeBin) : 'claude'
  const flags = [
    '--output-format stream-json', '--verbose', '--input-format stream-json',
    '--include-partial-messages', '--replay-user-messages', '--permission-prompt-tool stdio',
  ]
  if (opts.model !== undefined && opts.model !== 'default') {
    // Quoted as well as checked: a model id can carry `[1m]`, which a shell would glob.
    flags.push(`--model ${shellQuote(claudeModelArg(opts.model))}`)
  }
  if (opts.effort !== undefined) {
    if (!CLAUDE_EFFORTS.some((e) => e.id === opts.effort)) throw new Error(`Invalid effort: ${opts.effort}`)
    flags.push(`--effort ${opts.effort}`)
  }
  const mode = opts.policy === undefined ? opts.permissionMode : restrictedMode(opts.permissionMode)
  if (mode !== undefined) {
    if (!SAFE.test(mode)) throw new Error(`Invalid permission mode: ${mode}`)
    flags.push(`--permission-mode ${mode}`)
  }
  if (opts.policy !== undefined) flags.push(...policyFlags(opts.policy))
  // `fresh` starts a session that does not exist yet under this id; `forkOf` copies that session into it.
  const session = opts.forkOf !== undefined ? `--resume ${opts.forkOf} --fork-session --session-id` : opts.fresh === true ? '--session-id' : '--resume'
  return `exec ${bin} ${flags.join(' ')}${playbookFlags(extra)} ${session} ${sessionId}`
}
