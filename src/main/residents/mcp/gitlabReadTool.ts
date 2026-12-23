import type { GitlabReadRequest } from '@shared/gitlabReads'
import { ANSWER_PART_KEYS, answerPartSchema, parseAnswerPart } from './answerPartInput'
import { isAllowedReadPath, normaliseReadPath, READ_LIST, readRefusal } from './gitlabReadPath'
import { ok, text, tool, type Tool } from './toolKit'
import { withProactive } from './withProactive'

const GITLAB_READ_ARGS: ReadonlySet<string> = new Set(['path', ...ANSWER_PART_KEYS])

function parseRead(a: Record<string, unknown>): GitlabReadRequest | string {
  if (Object.keys(a).some((k) => !GITLAB_READ_ARGS.has(k))) return 'gitlab_read takes a path, and fromLine, search, fields and maxChars to read part of a long answer; it never sends a method or flags.'
  const raw = text(a.path, 500)
  if (raw === null) return readRefusal('')
  const path = normaliseReadPath(raw)
  if (!isAllowedReadPath(path)) return readRefusal(raw)
  const part = parseAnswerPart(a)
  return typeof part === 'string' ? part : { path, ...part }
}

export const GITLAB_READ_TOOL: Tool = tool<GitlabReadRequest>({
  name: 'gitlab_read', capability: 'gitlab.read',
  description: `Read GitLab (GET only). A full URL, a raw group/project and a missing leading slash are fixed for you. An answer over 20,000 characters is cut and says so: read part of it with search, fromLine, fields or maxChars, which work together. Readable, with all below them: ${READ_LIST}. Never variables, artifacts, hooks, keys or tokens.`,
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      ...answerPartSchema({ fromLine: 'a file, a job log or a list', search: ' In a job log it looks at the whole log.', fields: 'a JSON answer or JSON file' }),
    },
    required: ['path'], additionalProperties: false,
  },
  parse: parseRead,
  run: (a, call, deps) => withProactive(deps, async (c) => ok(await c.gitlabRead(a, deps.residents.currentOrigin(call.residentId)))),
})
