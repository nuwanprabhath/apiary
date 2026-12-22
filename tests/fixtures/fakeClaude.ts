/**
 * How long a test waits for the stand-in `claude` (`fake-claude-chat.mjs`) to start and answer.
 * A login shell and Node start in 0.3 s on an idle machine and took 2 s beside one lint run and
 * three test workers, so the limit is for a busy machine; a passing test never waits it out.
 */
export const CLAUDE_ANSWERS_MS = 15_000
