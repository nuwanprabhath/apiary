# ADR-0027: Terminal emulation runs in a worker thread

- **Status:** Accepted
- **Context:** Main keeps a headless xterm per live pty so it can read what is on the screen (activity,
  typed input, late-attach snapshots). xterm parses in ~12 ms slices per terminal, so with 20
  terminals catching up those slices ran back to back on main: event-loop delay up to 374 ms, and
  main routes every window's keystrokes.
- **Decision:** One worker thread (`src/main/pty/screenWorker.ts`, a second electron-vite entry like
  the search worker) owns every `Terminal`. Main posts writes joined per pty once per event-loop turn;
  the worker publishes each changed pty's plain screen and typed input at most every 100 ms, and
  `ScreenBuffers.read`/`typedInput` answer synchronously from that copy. `snapshot` is a request and
  reply. If the worker cannot start or stops, `ScreenBuffers` emulates in-process and logs once
  (scope `pty`), as the search worker does (ADR-0006).
- **Alternatives tried:** Staying in-process (the T1.0 `screens` benchmark: max event-loop delay
  374 ms for 20 terminals filling; 5.8 ms with the worker). A message per pty chunk was ruled out by
  the chunk rate (about 680 bytes per read on macOS, 9,000+ reads a second at 20 ptys).
- **Consequences:** A screen read is up to 100 ms old; callers already reason about time
  (`src/shared/activity.ts`). A worker that dies after starting takes the grids with it: the
  fallback keeps each pty's size and fills again from new output. Never add a synchronous read of
  the live grid on main.
- **Enforced by:** `tests/unit/screenWorker.test.ts` (one message per turn, no emulation on main,
  ordered resize and dispose, both fallbacks, the real bundled worker) and
  `tests/unit/screenSnapshot.test.ts`.
