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
  /** `shell`: the turn is over and Claude is at its prompt, with a background command still running
   *  (a command run inside a turn is `busy`; measured on 2.1.357). */
  status: 'idle' | 'busy' | 'shell' | null
}

/** A pty's screen as escape sequences that repaint it, and the size they were laid out for. */
export interface PtySnapshot {
  data: string
  cols: number
  rows: number
}
