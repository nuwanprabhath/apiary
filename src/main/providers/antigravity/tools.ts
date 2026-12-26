/** agy's tool calls, under the names and fields the timeline draws Claude's by. Pure. */
import { isRecord } from '@shared/guards'
import type { AcpTools } from '../acp/acpEvents'
import { acpRecords, acpString, contentText } from '../acp/acpGuards'

const parsed = (v: unknown): unknown => {
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v) as unknown
  } catch {
    return v
  }
}

function translateTool(call: Record<string, unknown>): { name: string; input: unknown } {
  const given = call.args ?? call.rawInput
  const args = isRecord(given) ? given : {}
  const diff = acpRecords(call.content).find((c) => c.type === 'diff')
  switch (call.name) {
    case 'run_command':
      return { name: 'Bash', input: { command: acpString(args.CommandLine), ...(typeof args.toolSummary === 'string' && { description: args.toolSummary }) } }
    case 'read_file':
      return { name: 'Read', input: { file_path: acpString(args.Path) } }
    case 'write_file':
      return { name: 'Write', input: { file_path: acpString(args.Path), content: acpString(args.Content) } }
    case 'edit_file':
      // The diff beside it holds the whole file twice, so only its path is used.
      return { name: 'Edit', input: { file_path: acpString(args.Path) || acpString(diff?.path), old_string: acpString(args.Target), new_string: acpString(args.Replacement) } }
    case 'call_mcp_tool':
      return { name: `mcp__${acpString(args.ServerName)}__${acpString(args.ToolName)}`, input: parsed(args.Arguments) ?? {} }
    default: {
      const input = diff === undefined ? args : { ...args, file_path: acpString(diff.path), old_string: acpString(diff.oldText), new_string: acpString(diff.newText) }
      return { name: acpString(call.name) || acpString(call.title) || 'tool', input }
    }
  }
}

/** Whether a permission request is for reading a file. */
export function isAgyRead(params: unknown): boolean {
  const call = isRecord(params) && isRecord(params.toolCall) ? params.toolCall : {}
  return call.name === 'read_file' && call.kind === 'read'
}

const EXIT_LINE = /^Command exited with code -?\d+\.?$/

/** `rawOutput` is a string, or `{ output, exit_code }` for a command; else the call's text content. */
function outputOf(call: Record<string, unknown>): { content: string; failedExit: boolean } {
  const raw = call.rawOutput
  if (typeof raw === 'string') return { content: raw.replaceAll('\r\n', '\n'), failedExit: false }
  if (isRecord(raw) && typeof raw.output === 'string') {
    const content = raw.output.replaceAll('\r\n', '\n').split('\n').filter((line) => !EXIT_LINE.test(line)).join('\n').trimEnd()
    return { content, failedExit: typeof raw.exit_code === 'number' && raw.exit_code !== 0 }
  }
  return { content: acpRecords(call.content).map((c) => contentText(c.content)).join('\n'), failedExit: false }
}

export const agyTools: AcpTools = {
  shown: translateTool,
  output: outputOf,
  summary: (call) => (isRecord(call.args) ? acpString(call.args.toolSummary) : ''),
}
