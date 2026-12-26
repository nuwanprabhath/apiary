/** OpenCode's tool calls under the names and fields the timeline draws Claude's by. Pure. */
import { isRecord } from '@shared/guards'
import { openCodeRecords, openCodeText, quotedName } from './fields'

export interface ShownTool { name: string; input: Record<string, unknown> }

interface FileChange { path: string; before: string; after: string }

const changesIn = (call: Record<string, unknown>): FileChange[] => openCodeRecords(call.content)
  .filter((c) => c.type === 'diff' && openCodeText(c.path) !== '')
  .map((c) => ({ path: openCodeText(c.path), before: openCodeText(c.oldText), after: openCodeText(c.newText) }))

const edited = ({ path, before, after }: FileChange): Record<string, unknown> => ({ file_path: path, old_string: before, new_string: after })

/** The file a call names outside its input, whose own fields are not documented. */
function fileOf(call: Record<string, unknown>): string {
  const [only, ...more] = openCodeRecords(call.locations)
  return more.length === 0 ? openCodeText(only?.path) : ''
}

/** The title, once it says more than the tool's name. */
const titleOf = (call: Record<string, unknown>): string => {
  const title = openCodeText(call.title)
  return title === openCodeText(call.name) ? '' : title
}

/** A tool with no row of its own: its name, its title and all it was given. */
function anyCall(call: Record<string, unknown>, given: Record<string, unknown>): ShownTool {
  const title = titleOf(call)
  return { name: openCodeText(call.name) || openCodeText(call.title) || 'tool', input: { ...given, ...(title !== '' && given.description === undefined && { description: title }) } }
}

function changeTool(call: Record<string, unknown>, given: Record<string, unknown>, name: 'Edit' | 'Write'): ShownTool {
  const [change, ...more] = changesIn(call)
  if (change === undefined) {
    const path = fileOf(call)
    return { name, input: { ...given, ...(path !== '' && { file_path: path }) } }
  }
  if (more.length > 0) return { name: 'Edit', input: { files: [change, ...more].map(edited) } }
  return name === 'Write' && change.before === '' ? { name, input: { file_path: change.path, content: change.after } } : { name: 'Edit', input: edited(change) }
}

/** `call` is the call as far as it is known: its first announcement has a name and no input. */
export function openCodeTool(call: Record<string, unknown>): ShownTool {
  const given = isRecord(call.rawInput) ? call.rawInput : {}
  switch (call.name) {
    case 'shell': {
      const command = openCodeText(given.command) || titleOf(call)
      return { name: 'Bash', input: { ...given, ...(command !== '' && { command }) } }
    }
    case 'edit':
    case 'patch': return changeTool(call, given, 'Edit')
    case 'write': return changeTool(call, given, 'Write')
    case 'read': {
      const path = fileOf(call)
      return { name: 'Read', input: { ...given, ...(path !== '' && { file_path: path }) } }
    }
    case 'webfetch': return { name: 'WebFetch', input: given }
    case 'subagent': return { ...anyCall(call, given), name: 'Agent' }
    // Drawn by their pattern alone, so without one they are shown whole.
    case 'grep':
    case 'glob': return openCodeText(given.pattern) === '' ? anyCall(call, given) : { name: call.name === 'grep' ? 'Grep' : 'Glob', input: given }
    default: return anyCall(call, given)
  }
}

/** What a finished call gave back; every part of it that is not text is named rather than dropped. */
export function openCodeOutput(call: Record<string, unknown>): { content: string; isError: boolean } {
  const isError = call.status === 'failed'
  const parts = openCodeRecords(call.content).flatMap((c): string[] => {
    if (c.type === 'diff') return []
    const inner = c.type === 'content' && isRecord(c.content) ? c.content : c
    return typeof inner.text === 'string' ? [inner.text] : [`[OpenCode sent something Apiary cannot show here: ${quotedName(inner.type)}]`]
  })
  const raw = isRecord(call.rawOutput) ? call.rawOutput : {}
  const said = [...parts, ...(isError && typeof raw.error === 'string' && !parts.includes(raw.error) ? [raw.error] : [])]
  const content = said.filter((text) => text !== '').join('\n').replaceAll('\r\n', '\n')
  return { content: content === '' && isError ? 'It failed, and OpenCode did not say why.' : content, isError }
}
