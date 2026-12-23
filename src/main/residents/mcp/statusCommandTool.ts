import type { AnswerPart } from '@shared/answerPart'
import { ANSWER_PART_KEYS, answerPartSchema, parseAnswerPart } from './answerPartInput'
import { text, tool, type Tool } from './toolKit'
import { OFFER, withProactive } from './withProactive'

const STATUS_COMMAND_ARGS: ReadonlySet<string> = new Set(['name', ...ANSWER_PART_KEYS])

export const STATUS_COMMAND_TOOL: Tool = tool<{ name: string | null; part: AnswerPart }>({
  name: 'run_status_command', capability: OFFER,
  description: 'Run one of the status commands the owner set up in Settings → Proactive, by name, and read what it wrote. It runs exactly as the owner wrote it and takes no arguments. '
    + 'Of a long output, read part with search, fromLine, fields or maxChars, which work together; the command runs again each time. Call it with no name to list the names.',
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'A name from the list' },
      ...answerPartSchema({ fromLine: 'what it wrote, or of a JSON list', search: '', fields: 'JSON output' }),
    },
    additionalProperties: false,
  },
  parse: (a) => {
    if (Object.keys(a).some((k) => !STATUS_COMMAND_ARGS.has(k))) return 'run_status_command takes a name, and fromLine, search, fields and maxChars to read part of a long output: the command itself runs exactly as the owner wrote it.'
    const part = parseAnswerPart(a)
    if (typeof part === 'string') return part
    if (a.name === undefined) return ANSWER_PART_KEYS.some((k) => a[k] !== undefined) ? 'fromLine, search, fields and maxChars read part of what a command wrote: give its name too.' : { name: null, part }
    const name = text(a.name, 40)
    return name === null ? 'name is the name of a status command. Leave it out to list them.' : { name, part }
  },
  run: (a, call, deps) => withProactive(deps, (c) => c.statusCommand(a.name, a.part, deps.residents.currentOrigin(call.residentId))),
})
