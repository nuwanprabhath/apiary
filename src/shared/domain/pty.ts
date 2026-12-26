/**
 * Which Claude session a running terminal is on right now, from Claude's own
 * `~/.claude/sessions/<pid>.json` — see `claudeSessionTracker.ts` in main.
 */
export interface PtySessionInfo {
  sessionId: string
  /** Claude's name for the session, or null when it has none. */
  name: string | null
  /** True when the user chose the name (`/rename`, `--name`) rather than Claude deriving one. */
  nameIsUser: boolean
  status: TerminalStatus | null
}

/** `shell`: the turn is over and Claude is at its prompt, with a background command still running
 *  (a command run inside a turn is `busy`; measured on 2.1.357). */
export type ClaudeTerminalStatus = 'idle' | 'busy' | 'shell'

/** `waiting`: a question or permission prompt is up. Claude's own file never says so here; another provider's terminal does. */
export type TerminalStatus = ClaudeTerminalStatus | 'waiting'

/** What each status answers: whether a reply is being written, whether Claude takes a prompt now, and whether stopping it would cut something off. */
const MEANS: Record<TerminalStatus, { replying: boolean; atPrompt: boolean; cutOffByStop: boolean }> = {
  idle: { replying: false, atPrompt: true, cutOffByStop: false },
  busy: { replying: true, atPrompt: false, cutOffByStop: true },
  shell: { replying: false, atPrompt: true, cutOffByStop: true },
  waiting: { replying: false, atPrompt: false, cutOffByStop: true },
}
const means = (question: keyof (typeof MEANS)['idle']) => (status: TerminalStatus | null): boolean => status !== null && MEANS[status][question]
export const isReplying = means('replying')
export const isAtPrompt = means('atPrompt')
export const isCutOffByStop = means('cutOffByStop')

/** A pty's screen as escape sequences that repaint it, and the size they were laid out for. */
export interface PtySnapshot {
  data: string
  cols: number
  rows: number
}
