import { claudeModelArg, type ChatPermissionMode } from '@shared/domain/chat'

/** What a start needs that the service decides: the MCP config file, the model, the kind's prompt and how it asks. */
export interface ResidentLaunch {
  mcpConfig: string
  model: string
  systemPrompt: string
  permissionMode: ChatPermissionMode
  /** The kind's `toolPolicy`: tools its claude may not use in any permission mode. None when absent. */
  disallowedTools?: readonly string[]
  /** A Claude Code settings file the kind wrote (its `pathFirst` hook), passed with `--settings`. */
  settingsFile?: string
  /** The session's display name (`--name`), which is the address other Claude sessions see; the resident's name. */
  name?: string
}

/** What every resident's claude may use without asking: Apiary's own tools. */
export const RESIDENT_ALLOWED_TOOLS: readonly string[] = ['mcp__apiary__*']

/**
 * The flags every resident's claude runs with: stream-json both ways, the user's own tools, settings
 * and MCP servers with Apiary's added (and allowed without asking), and every other permission
 * prompt sent over stdio, as chat mode does. The kind's disallowed tools are refused in every mode.
 * Each message written is replayed when claude takes it in, which is how `TurnOrigins` knows it was answered.
 */
export function residentFlags(launch: ResidentLaunch, resume: string | null): string[] {
  return [
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    '--model', claudeModelArg(launch.model),
    ...(launch.name !== undefined && launch.name !== '' ? ['--name', launch.name] : []),
    '--mcp-config', launch.mcpConfig, '--allowedTools', ...RESIDENT_ALLOWED_TOOLS,
    ...(launch.settingsFile !== undefined ? ['--settings', launch.settingsFile] : []),
    ...(launch.disallowedTools !== undefined && launch.disallowedTools.length > 0 ? ['--disallowedTools', ...launch.disallowedTools] : []),
    '--permission-mode', launch.permissionMode, '--permission-prompt-tool', 'stdio',
    '--append-system-prompt', launch.systemPrompt,
    ...(resume !== null ? ['--resume', resume] : []),
  ]
}

