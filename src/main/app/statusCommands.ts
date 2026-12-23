import { homedir } from 'node:os'
import { WHOLE_ANSWER, type AnswerPart } from '@shared/answerPart'
import { splitCommand } from '@shared/commandLine'
import { isRecord } from '@shared/guards'
import type { StatusCommand } from '@shared/settings/statusCommands'
import { fenceBlock } from '@shared/text'
import { createExec } from '../exec/run'
import { parsedJson, partOfAnswer } from '../proactive/answerPart'
import { fail, ok, type ToolResult } from '../residents/mcp/toolKit'

const TIMEOUT_MS = 30_000
const MAX_BUFFER = 1024 * 1024
const OUTPUT_MAX = 24_000
/** Output longer than this says how to read part of it: a hook on the person's machine may shorten a long answer before the agent sees it. */
const HINT_FROM = 8_000

const grouped = (n: number): string => n.toLocaleString('en-US')

/** The end of what a command wrote, fenced: a report's last lines hold its result, and `fenceBlock` alone keeps the head. */
function withOutput(said: string, output: string, stopped = false): string {
  if (output.trim() === '') return `${said} It wrote nothing.`
  const cut = output.length > OUTPUT_MAX
    ? ` It wrote ${stopped ? 'more than ' : ''}${grouped(output.length)} characters; only the last ${grouped(OUTPUT_MAX)} are shown.`
    : ''
  const hint = output.length > HINT_FROM && !stopped
    ? ` ${cut === '' ? `It wrote ${grouped(output.length)} characters. ` : ''}To read part of it, call again with this name and search (lines holding some words), fields (only some keys of JSON), or maxChars and fromLine (page by page).`
    : ''
  return `${said}${cut}${hint} It wrote:\n${fenceBlock(output.slice(-OUTPUT_MAX), OUTPUT_MAX)}`
}

/** What a finished command wrote: whole, or the part asked for, as `gitlab_read` gives a part of an answer. Throws when there is no such part. */
function partWritten(said: string, stdout: string, all: string, part: AnswerPart): string {
  if (all.trim() === '' || Object.values(part).every((v) => v === null)) return withOutput(said, all)
  const json = parsedJson(stdout)
  const read = typeof json === 'object' && json !== null ? json : all
  const given = partOfAnswer(read, part, { keepEnd: false, alsoTry: '' })
  const hint = given.length > HINT_FROM && part.maxChars === null ? ` It is ${grouped(given.length)} characters: add maxChars to read it page by page.` : ''
  return `${said}${hint} The part asked for of what it wrote:\n${fenceBlock(given, OUTPUT_MAX)}`
}

/** What came of a run that did not end well. Never the error's own message: that repeats the command text. */
function failedRun(name: string, e: unknown, part: AnswerPart): ToolResult {
  const cause = e instanceof Error && isRecord(e.cause) ? e.cause : {}
  const written = [cause.stdout, cause.stderr].filter((s): s is string => typeof s === 'string' && s !== '').join('\n')
  const { code } = cause
  // An exit code is the command's answer (a check that found something), not a failed call.
  if (typeof code === 'number') return ok(partWritten(`${name} exited with an error (code ${String(code)}).`, typeof cause.stdout === 'string' ? cause.stdout : '', written, part))
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return fail(withOutput(`${name} wrote too much and was stopped.`, written, true))
  if (cause.killed === true) return fail(withOutput(`${name} took too long and was stopped.`, written))
  if (typeof cause.signal === 'string') return fail(withOutput(`${name} was ended by ${cause.signal}.`, written))
  return fail(`${name} could not be started${typeof code === 'string' ? ` (${code})` : ''}. The owner can check it in Settings → Proactive → Status commands.`)
}

/** Runs the owner's status commands by name: the stored words only, without a shell, one run of a name at a time. */
export function statusCommandRunner(d: {
  settings: () => { statusCommands: readonly StatusCommand[] }
  timeoutMs?: number
}): (name: string | null, part?: AnswerPart) => Promise<ToolResult> {
  const running = new Set<string>()
  return async (name, part = WHOLE_ANSWER) => {
    const all = d.settings().statusCommands
    if (all.length === 0) return (name === null ? ok : fail)('The owner has set up no status commands. They can add them in Settings → Proactive → Status commands.')
    const names = `Status commands: ${all.map((c) => c.name).join(', ')}.`
    if (name === null) return ok(names)
    const found = all.find((c) => c.name === name)
    if (found === undefined) return fail(`There is no status command of that name. ${names}`)
    const split = splitCommand(found.command)
    if ('problem' in split) return fail(`${name} cannot be run: ${split.problem}`)
    if (running.has(name)) return fail(`${name} is still running. Try again when it has finished.`)
    running.add(name)
    const [program, ...args] = split.argv
    const exec = createExec({ timeoutMs: d.timeoutMs ?? TIMEOUT_MS, maxBuffer: MAX_BUFFER, killSignal: 'SIGKILL', scope: 'proactive', logAs: name })
    let out: string
    try {
      out = await exec(program, args, homedir())
    } catch (e) {
      return failedRun(name, e, part)
    } finally {
      running.delete(name)
    }
    return ok(partWritten(`${name} finished.`, out, out, part))
  }
}
