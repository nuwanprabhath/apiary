// What `claude` accepts, and nothing more: its options, and the lines written to a stream-json one. Shapes measured on
// 2.1.286 to 2.1.358 (src/main/chat/protocol.ts, mcpProtocol.ts, rateLimits.ts and pty/resumeCommand.ts say where).

/** How many values an option takes; `many` is every argument up to the next option. */
const OPTIONS = {
  '-p': 0, '--verbose': 0, '--include-partial-messages': 0, '--replay-user-messages': 0, '--fork-session': 0, '--safe-mode': 0,
  '--strict-mcp-config': 0, '--no-session-persistence': 0, '--version': 0,
  '--output-format': 1, '--input-format': 1, '--permission-prompt-tool': 1, '--model': 1, '--effort': 1, '--permission-mode': 1,
  '--settings': 1, '--append-system-prompt': 1, '--session-id': 1, '--resume': 1, '--json-schema': 1,
  '--disallowedTools': 'many', '--allowedTools': 'many', '--mcp-config': 'many', '--tools': 'many',
}
export const MODES = ['default', 'manual', 'auto', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions']
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** `{ options, prompt, wrong }`: each option's value (true for a bare one), what follows them, and the first thing refused. */
export function readArgs(args) {
  const options = {}
  const rest = []
  let wrong = null
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (arg === '--') { rest.push(...args.slice(i + 1)); break }
    if (!arg.startsWith('-') || arg === '') { rest.push(arg); continue }
    const takes = OPTIONS[arg]
    if (takes === undefined) { wrong ??= `unknown option '${arg}'`; continue }
    if (takes === 0) { options[arg] = true; continue }
    const values = []
    while (i + 1 < args.length && !args[i + 1].startsWith('-') && (takes === 'many' || values.length < takes)) values.push(args[i += 1])
    if (values.length === 0) wrong ??= `option '${arg}' argument missing`
    options[arg] = takes === 'many' ? values : values[0]
  }
  return { options, prompt: rest.join(' '), wrong: wrong ?? conflict(options) }
}

function conflict(o) {
  for (const flag of ['--session-id', '--resume']) if (o[flag] !== undefined && !UUID.test(o[flag])) return `Invalid session ID for ${flag}`
  if (o['--session-id'] !== undefined && o['--resume'] !== undefined && !o['--fork-session']) return '--session-id can only be used with --resume if --fork-session is also specified'
  if (o['--permission-mode'] !== undefined && !MODES.includes(o['--permission-mode'])) return `option '--permission-mode' argument '${o['--permission-mode']}' is invalid`
  if (o['--effort'] !== undefined && !EFFORTS.includes(o['--effort'])) return `option '--effort' argument '${o['--effort']}' is invalid`
  if (o['--input-format'] === 'stream-json' && o['--output-format'] !== 'stream-json') return '--input-format=stream-json requires --output-format=stream-json'
  if (o['-p'] && o['--output-format'] === 'stream-json' && !o['--verbose']) return 'When using --print, --output-format=stream-json requires --verbose'
  if (o['--no-session-persistence'] && !o['-p']) return '--no-session-persistence can only be used with --print mode'
  return null
}

const isText = (v) => typeof v === 'string' && v !== ''
const CONTROLS = {
  initialize: () => true,
  interrupt: () => true,
  get_settings: () => true,
  get_context_usage: () => true,
  mcp_status: () => true,
  set_permission_mode: (r) => MODES.includes(r.mode),
  set_model: (r) => isText(r.model),
  apply_flag_settings: (r) => EFFORTS.includes(r.settings?.effortLevel),
  mcp_toggle: (r) => isText(r.serverName) && typeof r.enabled === 'boolean',
  mcp_reconnect: (r) => isText(r.serverName),
  mcp_authenticate: (r) => isText(r.serverName),
}

/** Why claude would not take this line; null when it would. `asked` is the open request an answer is for. */
export function lineProblem(line, asked) {
  if (line.type === 'user') {
    const content = line.message?.content
    const written = Array.isArray(content) && content.length > 0 && content.every((b) => b.type === 'text' && isText(b.text))
    return line.message?.role === 'user' && written ? null : 'a message with no text'
  }
  if (line.type === 'control_request') {
    if (!isText(line.request_id)) return 'a request with no id'
    const check = CONTROLS[line.request?.subtype]
    if (check === undefined) return `a request it does not know: ${String(line.request?.subtype)}`
    return check(line.request) ? null : `a ${line.request.subtype} it cannot follow`
  }
  if (line.type === 'control_response') return answerProblem(line.response, asked)
  return `a line of a type it does not know: ${String(line.type)}`
}

function answerProblem(answer, asked) {
  if (asked === undefined) return 'an answer to a question that is not open'
  const said = answer?.response
  if (answer?.subtype !== 'success' || said === undefined) return 'an answer with nothing in it'
  if (said.behavior === 'deny') return isText(said.message) ? null : 'a refusal with no reason'
  if (said.behavior !== 'allow') return 'neither allowed nor denied'
  if (typeof said.updatedInput !== 'object' || said.updatedInput === null) return 'allowed without the input to run with'
  const { answers, ...input } = said.updatedInput
  if (JSON.stringify(input) !== JSON.stringify(asked.input)) return 'allowed with other input than it asked about'
  if (asked.questions !== undefined && !asked.questions.every((q) => isText(answers?.[q]))) return 'a question left without an answer'
  if (said.updatedPermissions !== undefined && JSON.stringify(said.updatedPermissions) !== JSON.stringify(asked.suggestions)) return 'a rule it did not offer'
  return null
}
