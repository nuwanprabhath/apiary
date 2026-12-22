import { text, tool, type Tool } from './toolKit'
import { OFFER, withProactive } from './withProactive'

export const STATUS_COMMAND_TOOL: Tool = tool<{ name: string | null }>({
  name: 'run_status_command', capability: OFFER,
  description: 'Run one of the status commands the owner set up in Settings → Proactive, by name, and read what it wrote. It runs exactly as the owner wrote it and takes no arguments. Call it with no name to list the names.',
  inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'A name from the list' } }, additionalProperties: false },
  parse: (a) => {
    if (Object.keys(a).some((k) => k !== 'name')) return 'run_status_command takes only a name: the command runs exactly as the owner wrote it.'
    if (a.name === undefined) return { name: null }
    const name = text(a.name, 40)
    return name === null ? 'name is the name of a status command. Leave it out to list them.' : { name }
  },
  run: (a, call, deps) => withProactive(deps, (c) => c.statusCommand(a.name, deps.residents.currentOrigin(call.residentId))),
})
