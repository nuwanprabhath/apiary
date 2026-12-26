import type { BackgroundTask } from './backgroundTasks'
import { CANCEL_KEY, questionPart } from './claudeMessageBox'
import type { ChatState } from './domain/chat'
import { readTerminalPrompt } from './terminalPrompt'

/** `background`: Claude is done, and only commands it left running go on. */
export type ActivityStatus = 'running' | 'waiting' | 'background' | 'idle' | 'stopped'

/** Output within this long is still "in progress" rather than "gone quiet". */
export const RUNNING_WINDOW_MS = 2000

/**
 * How much of the screen the patterns below look at. Claude Code's state lives at the bottom (the
 * composer, the spinner line, a prompt box); above it is conversation, which could match a pattern.
 * What is asked is looked for only where a question can be (`questionPart`).
 */
const TAIL_LINES = 15

function tail(screen: string): string {
  return screen.split('\n').filter((l) => l.trim() !== '').slice(-TAIL_LINES).join('\n')
}

/**
 * A prompt that is unambiguously waiting for the user, as Claude Code draws it. Every alternative
 * was read off a recorded session (`tests/fixtures/activity/`):
 *
 * - `Do you want to proceed?` — the permission box's question line.
 * - `Enter to confirm · Esc to cancel` — the footer under any selection list, including the
 *   folder-trust prompt at startup, whose options are words rather than numbers. Claude Code
 *   2.1.358 writes it in lower case, which counts only as the whole footer: prose says it too.
 * - `❯ 1.` — the option cursor on a numbered choice, counted only with the menu's own footer
 *   (`OPTION_CURSOR`, `CANCEL_KEY`).
 *
 * These are contiguous strings only because the classifier is handed a *rendered screen*. In the
 * raw pty stream they are not: Claude positions each word with its own cursor-move escape, so
 * `Do you want to proceed?` never appears as those bytes in that order anywhere.
 */
const PROMPT_PATTERN = /Do you want to proceed\?|Enter to confirm|enter to confirm · esc to cancel/

/** A plan's approval, known by its question and the cursor on a choice under it: its footer has not been recorded. */
const PLAN_APPROVAL = /Would you like to proceed\?[^\n]*\n(?:\s*\d+\.[^\n]*\n){0,4}\s*❯\s*\d+\./

/**
 * Claude Code shows each message you sent with `❯ ` before it, so a message that starts a numbered
 * list reads `❯ 1. …`, the same as a choice's cursor. On a terminal no pane has resized (80×24) it
 * sits in the lines read here, and the tab showed a question that was not there. Every choice
 * Claude draws ends with `Esc to cancel` (the permission box, a question's picker; recorded in
 * `tests/fixtures/activity/`), and a sent message never does.
 */
const OPTION_CURSOR = /❯\s*\d+\./

/**
 * Claude actively working: the spinner line carries a live elapsed timer in parentheses
 * (`· Forging… (2s · thinking)`), and some builds add an interrupt hint. The finished form is
 * `✻ Cogitated for 15s · done 10:39 AM` — no parentheses — so this cannot mistake a completed
 * turn for a running one.
 */
const WORKING_PATTERN = /\(\d+s\b[^)]*\)|esc to interrupt/i

/**
 * A human-readable name for a status: the status dot's `aria-label` (its colour and motion alone
 * reach neither a screen reader nor colour-blind users) and `ActivityLegend`'s row titles.
 */
export function describeActivityStatus(status: ActivityStatus): string {
  switch (status) {
    case 'running': return 'Running'
    case 'waiting': return 'Waiting for input'
    case 'background': return 'Background command'
    case 'idle': return 'Idle'
    case 'stopped': return 'Stopped'
  }
}

/**
 * What a session is doing right now, from the text on its terminal screen.
 *
 * `screen` is a *rendered* grid — `ScreenBuffers.read()` in `src/main/pty/screen.ts` — not the raw
 * pty stream: a TUI repaints in place, so the bytes it sent are not the text a person sees.
 *
 * The order matters. A prompt outranks everything, because a prompt box repaints its own footer
 * while it waits and would keep reading as "running". Then Claude's spinner. Only then bare
 * recency, which covers a tab running something that is not Claude (a build, a plain shell).
 */
export function classifyActivity(
  screen: string,
  lastOutputAtMs: number,
  now: number,
  ptyAlive: boolean,
): ActivityStatus {
  return explainActivity(screen, lastOutputAtMs, now, ptyAlive).status
}

function fromBottom(text: string, pattern: RegExp): number | null {
  const at = text.split('\n').reverse().findIndex((line) => pattern.test(line))
  return at === -1 ? null : at + 1
}

/** Which rule of `classifyActivity` decided a status. */
export type ActivityRule = 'gone' | 'prompt' | 'spinner' | 'output' | 'quiet'

/**
 * `classifyActivity` with the rule that decided it, for the diagnostic log. `line` is where the
 * matching text sits, counted from the bottom of the screen's non-blank lines (1 is the last),
 * so a log can tell Claude's own footer from conversation without carrying any of its text.
 */
export function explainActivity(
  screen: string,
  lastOutputAtMs: number,
  now: number,
  ptyAlive: boolean,
): { status: ActivityStatus; rule: ActivityRule; line: number | null } {
  if (!ptyAlive) return { status: 'stopped', rule: 'gone', line: null }
  const text = tail(questionPart(screen))
  const asks = PROMPT_PATTERN.test(text) || PLAN_APPROVAL.test(text) || (OPTION_CURSOR.test(text) && CANCEL_KEY.test(text))
  // A long choice has its cursor further up than the tail.
  if (asks || readTerminalPrompt(screen) !== null) {
    return { status: 'waiting', rule: 'prompt', line: fromBottom(text, PROMPT_PATTERN) ?? fromBottom(text, OPTION_CURSOR) ?? fromBottom(text, CANCEL_KEY) }
  }
  const whole = tail(screen)
  if (WORKING_PATTERN.test(whole)) return { status: 'running', rule: 'spinner', line: fromBottom(whole, WORKING_PATTERN) }
  if (now - lastOutputAtMs <= RUNNING_WINDOW_MS) return { status: 'running', rule: 'output', line: null }
  return { status: 'idle', rule: 'quiet', line: null }
}

/**
 * The one status that speaks for several (a session open in several windows, the tabs of a pane):
 * running if any is, then waiting (it needs you), then a background command, then whichever came
 * first; null for none.
 */
export function strongestActivity(statuses: readonly ActivityStatus[]): ActivityStatus | null {
  return statuses.find((s) => s === 'running') ?? statuses.find((s) => s === 'waiting')
    ?? statuses.find((s) => s === 'background') ?? statuses[0] ?? null
}

/**
 * What an idle claude's background tasks make of it; they run with nothing on the screen. A subagent
 * is Claude still at work; with only commands left (a server, a watcher) Claude is done.
 */
export function withBackgroundTasks(status: ActivityStatus, tasks: readonly Pick<BackgroundTask, 'kind'>[]): ActivityStatus {
  if (status !== 'idle' || tasks.length === 0) return status
  return tasks.some((t) => t.kind === 'agent') ? 'running' : 'background'
}

export function chatActivity(chat: ChatState | null): ActivityStatus {
  if (chat === null || chat.status === 'exited') return 'stopped'
  if (chat.permissions.length > 0 || chat.elicitations.length > 0) return 'waiting'
  if (chat.status === 'busy') return 'running'
  return withBackgroundTasks('idle', chat.backgroundTasks ?? [])
}
