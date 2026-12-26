# Terminals and PTYs

Read with root CLAUDE.md; this covers pty spawning, prompt delivery and prompt shortening. See also
[docs/architecture/windows-and-tabs.md](../../../docs/architecture/windows-and-tabs.md) for who a
pty belongs to across windows, and
[src/renderer/CLAUDE.md](../../renderer/CLAUDE.md) for xterm's key handling and painting.

- Shells can be spawned with extra environment (`SpawnOptions.env`); `promptPath.ts` uses it to set
  `PROMPT_DIRTRIM`, which is bash's own way to shorten `\w` — chosen over writing a `PS1` because
  overwriting a prompt someone configured themselves, from a checkbox, is not a trade anyone would
  take. zsh has no equivalent for the trim and is deliberately left alone there; the separate
  Minimal Prompt setting below *does* use a shim for zsh.
- Sessions are resumed as `$SHELL -l -c 'exec claude --resume <uuid>'`. The login shell is what puts
  nvm/homebrew installs of `claude` on `PATH` (`resumeCommand.ts` builds the command). The shell,
  `-l -c` argv and env are `exec/loginShell.ts`'s `loginShellInvocation`, shared with
  `spawnLoginShell`; `ptyManager` keeps only the node-pty spawn call, so do not rebuild the recipe here. Another
  agent's terminal is started with its adapter's `env` rules, which hold after the profile has run.
- **Writing to a PTY is not the same as a program receiving it.** Until a full-screen program starts
  and puts the tty in raw mode, the line discipline is in canonical mode: it buffers by line and
  translates carriage return to newline. A prompt written into that window arrives mangled — this is
  exactly the bug behind "the message appears in Claude's input box but never sends". `sendPrompt`
  waits for the child to take the screen (`CSI ?1049h`) and for its output to settle before writing.
  If you touch prompt delivery, `tests/integration/appService/composer.test.ts` has a stand-in
  slow-starting TUI that reproduces the failure.
- Multi-line prompts are delivered as a bracketed paste (`ESC[200~ … ESC[201~`), or the first newline
  submits a fragment.

## One entry per id

Everything `PtyManager` knows about a pty id is one `PtyEntry` in one map, replaced or dropped as a
unit. `kill()` returns before the child has exited, so its `onData`/`onExit` arrive after a respawn
under the same id: each callback first checks `entries.get(id).child === child` and does nothing
when it is no longer the occupant. A new per-pty field goes on `PtyEntry`, never in a second map
(`tests/unit/architecture/perIdState.test.ts`).

## Kill and write results

`killAndWait(id, timeoutMs)` returns `'exited'` (stopped on the default signal, or no child),
`'killed'` (only after SIGKILL to the process group, then the pid) or `'alive'` (still running 1 s
after SIGKILL); a caller that needs the process gone (`ChatService.start` with `takeOver`,
`TerminalService.respawn`) throws on `'alive'`. `write` returns false when there is no live child or
the write threw, and `sendPrompt` then throws so the composer keeps its text. Exit handlers get the
signal as a third argument. Entries without a child beyond 500 are forgotten, oldest first; `kill()`
and an exit never delete one, since `resolveShellCwd` reads `cwd` from a recent dead entry.

## Flow control

A window acknowledges `ptyData` it has drawn (`ptyAck`, by string length, batched per 100 ms from
xterm's write callback); `WindowAttachments` counts what each attached window has not acknowledged,
pauses the pty at 1 MB behind for the slowest window and resumes it at 256 KB or when that window
detaches. Only the child's reads stop (`pauseOutput`, on the read handle: node-pty's own `pause()`
never reads again on macOS if output is waiting at `resume()`); the headless screen sees every byte
that is read. One coalescer flush sends at most 256 KB. The coalescer flushes a quiet pty on
`setImmediate` and holds a pty that flushed in the last 8 ms to the window's end: macOS delivers
about 680 bytes per read, so `setImmediate` alone joined nothing, and 8 ms cut `ptyData` messages
96% at 20 x 1 MB/s. **Not on Linux** (`PAUSES_READS`): there neither way of pausing reads again
after a resume, so the pty is never paused and only the flush cap applies.

## Minimal prompt

**Minimal prompt** (`terminalMinimalPrompt`, default on) is also in `promptPath.ts`: bash gets
`PROMPT_COMMAND="PS1='\$ '"` (runs after `.bashrc`, works in bash 3.2), zsh gets `ZDOTDIR` = a shim
written at startup (`<userData>/prompt-shim/zsh`) that sources the user's own four files from
`APIARY_USER_ZDOTDIR` and appends a `precmd` hook. Verified with real bash 3.2/5.3/zsh on macOS and
bash 5.2/zsh 5.9 on Ubuntu 24.04 (Docker). It overrides the path trim above.

## Links a program opens (`$BROWSER`)

Every pty gets `BROWSER` = `<userData>/bin/apiary-browser` and `APIARY_LINK_TOKEN`
(`linkHelper.ts`). The script writes the link to its own terminal as `ESC ] 7701 ; <token> ; <url>
BEL`; `PtyManager` takes every such sequence out of the output (split across chunks too) and hands
the ones with this run's token to `onLink`, so a `cat` of the sequence opens nothing. The link goes
to the window that last typed into the pty (`WindowAttachments.sendToInputWindow`), which opens it
on its own machine (`openTerminalLink`): for a remote window that is the home machine, which also
relays a `localhost:<port>` sign-in callback back to the work machine (`src/main/remote/linkBridge.ts`,
`src/main/remote/signInCallback.ts`). Claude Code's `/login` then finishes with one click.
`tests/remote/remote.test.ts` runs the whole path over real SSH in Docker.

## Snapshots, not raw replay

A view that attaches late to a running pty (a second window, a tab switched back to) is caught up
from a rendered snapshot, never from a raw byte replay — the byte stream was produced at whatever
widths the session had over its life, and replaying it into a narrower pane scrambles the
conversation. Full story: [docs/architecture/windows-and-tabs.md](../../../docs/architecture/windows-and-tabs.md).

## Screens run in a worker

Every pty's headless terminal lives on one worker thread (`screenWorker.ts`), not on main: 20
terminals catching up stalled main's event loop for up to 374 ms, 5.8 ms with the worker.
`ScreenBuffers` (`screen.ts`) keeps its public shape; `ScreenClient` (`screenClient.ts`) posts writes
joined per pty once per event-loop turn, applies a resize, dispose or snapshot after the writes
before it, and keeps the screen and typed input the worker publishes (at most every 100 ms, changed
ptys only), so `read` and `typedInput` are synchronous but up to 100 ms old. If the worker is not
built beside the bundle (Vitest, the CJS benchmark), fails to start or stops, `LocalScreens` emulates
in-process and the switch is logged once. Why: [ADR-0027](../../../docs/adr/0027-terminal-emulation-runs-in-a-worker-thread.md).

## Adding a setting here

If you change a default for `terminalMinimalPrompt` or add a similar pty-environment setting, see
root CLAUDE.md's "How to add… a setting" recipe — a default change reaches nobody without a
migration (`SETTINGS_VERSION`).
