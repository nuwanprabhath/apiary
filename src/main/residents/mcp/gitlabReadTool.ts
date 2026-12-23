import type { GitlabReadRequest } from '@shared/gitlabReads'
import { isAllowedReadPath, normaliseReadPath, READ_LIST, readRefusal } from './gitlabReadPath'
import { intIn, ok, text, tool, type Tool } from './toolKit'
import { withProactive } from './withProactive'

const LINE_NUMBER_MAX = 10_000_000
const FIELDS_MAX = 20
const FIELD_RE = /^[\w-]{1,60}$/
const ARGS = new Set(['path', 'fromLine', 'search', 'fields'])

function parseRead(a: Record<string, unknown>): GitlabReadRequest | string {
  if (Object.keys(a).some((k) => !ARGS.has(k))) return 'gitlab_read takes a path, and fromLine, search and fields to read part of a long answer; it never sends a method or flags.'
  const raw = text(a.path, 500)
  if (raw === null) return readRefusal('')
  const path = normaliseReadPath(raw)
  if (!isAllowedReadPath(path)) return readRefusal(raw)
  const fromLine = a.fromLine === undefined ? null : intIn(a.fromLine, 1, LINE_NUMBER_MAX)
  if (a.fromLine !== undefined && fromLine === null) return 'fromLine is a line number, 1 or more.'
  const search = a.search === undefined ? null : text(a.search, 200)
  if (a.search !== undefined && search === null) return 'search is 1 to 200 characters to look for, as plain text.'
  if (a.fields === undefined) return { path, fromLine, search, fields: null }
  const fields = Array.isArray(a.fields) ? a.fields.filter((f): f is string => typeof f === 'string' && FIELD_RE.test(f)) : []
  if (!Array.isArray(a.fields) || fields.length === 0 || fields.length !== a.fields.length || fields.length > FIELDS_MAX) {
    return `fields is a list of 1 to ${String(FIELDS_MAX)} key names, such as ["name", "status"]: single names, not paths; each is kept wherever it is in the JSON.`
  }
  return { path, fromLine, search, fields }
}

export const GITLAB_READ_TOOL: Tool = tool<GitlabReadRequest>({
  name: 'gitlab_read', capability: 'gitlab.read',
  description: `Read GitLab (GET only). A full URL, a raw group/project and a missing leading slash are fixed for you. An answer over 20,000 characters is cut and says so: read part of it with search, fromLine or fields, which work together. Readable, with all below them: ${READ_LIST}. Never variables, artifacts, hooks, keys or tokens.`,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      fromLine: { type: 'number', description: 'Start at this line of a file, a job log or a list (one entry to a line).' },
      search: { type: 'string', description: 'Only the lines holding this text (any case), numbered, with two lines around each. In a job log it looks at the whole log.' },
      fields: { type: 'array', items: { type: 'string' }, description: 'Only these keys of a JSON answer or JSON file, wherever they are in it, such as ["id", "name", "status"].' },
    },
    required: ['path'], additionalProperties: false,
  },
  parse: parseRead,
  run: (a, call, deps) => withProactive(deps, async (c) => ok(await c.gitlabRead(a, deps.residents.currentOrigin(call.residentId)))),
})
