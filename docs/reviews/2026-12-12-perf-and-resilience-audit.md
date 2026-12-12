# Apiary performance and resilience audit, 2026-12-12

Reviewed at 1.107.18 (commit `ae169a94`). This is a work plan as much as a report: section 1 is the
scorecard, section 2 the findings with their evidence, section 3 the implementation waves a
coordinator agent can hand to parallel sub-agents, and the appendix the benchmark harness so any
number here can be measured again.

## How to read this

**How the audit was done.** One reviewer read the main process (`src/main/`, about 33,000 lines),
the renderer paths that receive high-rate pushes, `CLAUDE.md`, the nested `CLAUDE.md` files, the
ADRs and the earlier perf work (`docs/perf/2026-10-17-load-benchmark.md`,
`docs/architecture/memory-resilience.md`). Then the real main-process classes were run under plain
Node outside Electron, against a synthetic library and real ptys, with a harness bundled the same way
`scripts/bench/libraryScale.mjs` bundles its fixture (esbuild, an inert stand-in for `electron`).
Every scenario ran in a fresh `node --expose-gc` process. The harness is in the appendix; its
temporary folder (`/tmp/apiary-bench-20261212-101453`) was deleted afterwards.

Each finding is marked **ran** (reproduced by running code; the number is measured), **read** (from
the code only) or **inferred** (follows from a measured fact plus a documented limit, not run to the
end because doing so would harm the machine).

**Machine and load.** Apple M4, 10 cores, 16 GB, macOS 27.2.1, Node 22.23.4, Electron 45
(node-pty 1.1.0, better-sqlite3 13, chokidar 6.0.0, @xterm/headless 6). Other work was running on
the Mac (load average 2.3 to 4.4 during the runs), so wall times are a little pessimistic; CPU times
and counts are not affected.

**Linux.** The platform-sensitive scenarios (pty descriptors, orphans, the crashed-window stall,
pty throughput, headless screens, the watcher, the chat line buffer) were run again on Linux, in a
Docker container from `ubuntu:26.04` (kernel 7.0.14-linuxkit, arm64, 10 CPUs, Node 22.23.4, the same
node-pty 1.1.0, `kernel.pty.max` 4096). The container runs in a VM on the same Mac, so its times are
comparable to each other, not to a bare Linux machine. What a container cannot show (systemd
scopes, the real app under weeks of use) was checked read-only on the maintainer's Ubuntu 26.04 work
machine (systemd 259, kernel 7.0.0, 24 CPUs, 61 GB), plus one test there with two `sleep`s of the
reviewer's own in a scope of their own, removed afterwards. The scorecard gives both platforms;
findings say where they differ.

**What was not measured.** Real Electron IPC (no replay recordings exist and making them spends
tokens; `webContents.send` was stood in for by `v8.serialize`, the same serializer family, plus a
message count), the renderer's own CPU, a systemd OOM kill under real pressure (not run on a
machine in use), and Windows. Each gap is named again where it matters.

**Event-loop delay.** Measured with `monitorEventLoopDelay({ resolution: 5 })`, so 5 ms is the
floor of every p50; read the p99 and the max.

**Severity.** High: an agent hangs, processes or kernel resources leak for good, or the whole Mac is
affected. Medium: measurable main-thread time or memory that grows with library size or agent count.
Low: inefficiency or a gap with no measured harm today.

### Baseline checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | passes, 10.2 s |
| `npm run test:unit` | 329 files, 3,174 passed, 2 expected failures, 13.1 s |
| `npm run test:e2e:smoke` | 14 passed, 28.3 s; no Electron process left behind |

## 1. Executive summary and scorecard

The main process is in good shape where it was designed for scale: transcript paging, the search
index, persisted state and the session watcher all measured well, and the October load work holds.
The problems are at the process boundary: what happens to ptys, children and windows when they end
or die.

1. **High: every pty Apiary opens leaks its `/dev/ptmx` master on macOS.** node-pty 1.1.0 keeps three
   descriptors per pty (the master, the revoked slave and a kqueue) after the child exits, however it
   exits; `destroy()` and garbage collection do not release them. macOS allows 511 ptys in total
   (`kern.tty.ptmx_max`), shared by every app. node-pty 1.2.0-beta.19 does not leak. Linux does not
   leak with either version. **ran**
2. **High, both platforms: killing an agent leaves its tool commands running.** Claude Code starts
   each Bash tool command in a session and process group of its own. Apiary's three kill paths (pty
   `kill`/`killAndWait`, its SIGKILL escalation, and `spawnLoginShell.stop` for chats and residents)
   signal only the agent's own group, so a test runner, build or server it started survives as an
   orphan, holding its memory. Reproduced on macOS and Linux, and found in the field: on the
   maintainer's Ubuntu machine a terminal scope from two days earlier still held an 84 MB `python3`
   tool process, a day after Apiary itself had restarted. **ran**
3. **High on macOS, medium on Linux: a crashed window is never let go.** A renderer that dies is not
   destroyed, so its pty attachments stay and it never acknowledges output again. On macOS flow
   control pauses each of its ptys at 1 MB and the agent blocks writing to its terminal. On Linux
   reads are never paused, so the agent runs on while main keeps sending its output (13 MB in 8 s
   for one agent) to a window that is gone. Main has no `render-process-gone` handler, so nothing
   detaches or reloads the window. **ran** (mechanism), **read** (no handler)
4. **Medium: pty output goes to windows one kernel read at a time.** macOS delivers about 680 bytes
   per read, and the coalescer flushes on `setImmediate`, so 20 busy terminals in two windows sent
   43,322 `ptyData` messages a second. An 8 ms coalescing window cut that by 96% (to 1,653/s), main
   CPU by 17% and the worst event-loop delay from 112 ms to 40 ms, with higher throughput. Linux
   reads are about four times larger, so the same load sent 12,386 messages a second; the window
   cut that by 87% (to 1,661/s) but did not lower main's CPU there. **ran**
5. **Medium, both platforms: headless terminal emulation is main's largest cost under terminal
   load, and it stalls the loop in bursts.** Each live pty's `@xterm/headless` parses on main's timer
   phase for up to about 12 ms per turn; 20 ptys catching up at once held the loop for 202 ms at p50
   and 309 ms at worst (Linux: 237 and 289 ms). It was 39% of main's busy time in the 20-pty run.
   **ran**
6. **Medium: the Claude usage totals re-read whole transcripts.** A transcript that grew is parsed
   again from byte 0 on every poll (every 5 min, every 30 s near a limit, once per signed-in
   account). On the maintainer's real library, one grow of its 755 MB transcript costs 1.46 s of
   main CPU, and the cold total costs 3.8 s. Every usage entry for six months is held in the heap,
   about 265 bytes each. **ran**
7. **Medium-low:** a resident's `read_session` reads the whole transcript per call (124 ms for 50 MB,
   linear in size); chat's stdout line buffer is quadratic in line length (1.1 s and a 544 MB heap
   peak for one 32 MB line, 928 ms and 515 MB on Linux); the remote server queues everything but
   `ptyData` without bound while its socket is congested. **ran / read**

### Scorecard

Measured on macOS unless the Linux column says otherwise; "same" means the scenario is pure
JavaScript or SQLite and was not run again. The verdict is for the worse of the two.

| Area | Metric | macOS | Linux (container) | Verdict |
| --- | --- | --- | --- | --- |
| Transcript index | 50 MB file, 21,580 lines | 29 ms wall, 0.2 MB retained, loop max 5 ms | same | good |
| Transcript index | real 755 MB file, 139,348 lines | 829 ms wall (streamed, loop max 6 ms) | same | good |
| Transcript page | 200 messages from 50 MB | 8.1 ms; 441 KB over IPC | same | good |
| In-transcript find | full scan of 50 MB | 92 ms, yields every 4 MB | same | good |
| Search index | first pass, 600 sessions, 556 MB | 12.8 s (43 MB/s), CPU 11.0 s, RSS 150 MB, heap 46 MB | same | acceptable |
| Search index | loop delay during first pass | p99 38.6 ms, max 99 ms | same | medium |
| Search index | 10 grown files / unchanged pass | 273 ms / 10 ms | same | good |
| Search DB | size; after 30 rounds of 7.9 MB appends | 62.3 MB; 66.9 MB plus 5.4 MB WAL, 3% free pages | same | good |
| Usage totals | cold, synthetic (600 files) | 1.95 s wall, 1.37 s CPU, 96,954 entries, 24.5 MB heap | same | medium |
| Usage totals | cold, real library (215 files) | 5.8 s wall, 3.8 s CPU, 68,888 entries, 17.9 MB heap | same | medium |
| Usage totals | one grow of the real 755 MB file | 1.40 s wall, 1.46 s CPU | same | medium |
| Resident read | `KnowledgeService.read` on 50 MB | 124 ms wall, 164 ms CPU, heap peak 22 to 46 MB | same | medium-low |
| Headless screens | 20 x (200x50 + 1,000 lines) | 0.5 MB each, 10.6 MB total | 0.5 MB each, 10.6 MB total | good |
| Headless screens | 20 catching up at once | loop p50 202 ms, max 309 ms | loop p50 237 ms, max 289 ms | medium |
| Live ptys | 20 x 256 KB/s, 2 windows | main 29% of a core, loop p99 8.4 / max 108 ms, RSS 214 MB | main 28%, loop p99 10.9 / max 44 ms, RSS 233 MB | acceptable |
| Live ptys | 20 x 1 MB/s, 2 windows | main 54% of a core, loop p99 7.4 / max 112 ms, RSS 250 MB | main 44%, loop p99 8.1 / max 20 ms, RSS 254 MB | medium |
| IPC rate | 20 x 1 MB/s, 2 windows | 43,322 `ptyData` messages/s (21,661 reads/s) | 12,386 messages/s (6,193 reads/s) | medium |
| IPC rate | same, 8 ms coalescing window | 1,653 messages/s, main 45% of a core, loop max 39.5 ms | 1,661 messages/s, main 47%, loop max 21 ms | fix |
| Pty descriptors | after 120 pty lifetimes | 21 to 382 (+3 per pty, never released) | 36 to 37, flat; no `/dev/ptmx` held | high (macOS only) |
| Pty descriptors | node-pty 1.2.0-beta.19, 60 lifetimes | 21 to 22 | 18 to 19 (1.1.0 the same) | fix |
| Process cleanup | direct children after `killAll` (20 ptys) | 0 left, 12 to 17 ms | 0 left | good |
| Process cleanup | tool command in its own group, 3 kill paths | survives in 3 of 3 | survives in 3 of 3; one found in the field | high |
| Crashed window | agent output with a non-acking window attached | child stuck at 1,353 KB written for 8 s; resumes on detach | no stall; 13.1 MB read and sent to the dead window in 8 s | high (macOS), medium (Linux) |
| Chat stdout | one 32 MB line in 64 KB chunks | 1.10 s CPU, heap peak 544 MB (20 ms, 198 MB when the scan resumes) | 928 ms CPU, 515 MB (11 ms, 230 MB) | medium-low |
| Session watcher | descriptors, 600 and 3,000 transcripts | flat at 21 (FSEvents) | flat at 37; inotify watches 31 and 151 (one per folder) | good |
| Session watcher | 20 files appended at 5 Hz for 10 s | 5.6% CPU, loop max 110 ms, 0 events until writes stop | 7.3% CPU, loop max 12 ms, 0 events until writes stop | low |

## 2. Findings

Each finding has an id used by the tasks in section 3.

### 2.1 UI snappiness and the render pipeline (main side)

**P-1 (medium, ran): pty output is sent one kernel read at a time.**
`PtyManager.spawn` forwards every `onData` chunk (`src/main/pty/ptyManager.ts:199-209`) to
`PtyDataCoalescer.push` (`src/main/ipc/handlers/tabs.ts:55`), which flushes on `setImmediate`
(`src/main/terminals/ptyDataCoalescer.ts:34-37`). The design assumed node-pty hands over many small
chunks within one tick. On macOS each pty read is its own poll-phase callback of about 680 bytes,
so `setImmediate` runs between them and almost nothing is joined: 21,661 reads a second became
21,661 flushes, each sent to both attached windows (`WindowAttachments.sendEach`,
`src/main/windows/windowAttachments.ts:150-158`).

| 20 ptys x 1 MB/s, 2 windows | `setImmediate` (today) | 8 ms window |
| --- | ---: | ---: |
| `ptyData` messages/s | 43,322 | 1,653 |
| Raw throughput | 14.1 MB/s | 16.7 MB/s |
| Main CPU over 16.7 s | 9.0 s (54%) | 7.5 s (45%) |
| Event-loop delay max | 112 ms | 39.5 ms |
| Serialization time | 742 ms | 102 ms |

On Linux a pty read returns about 2.6 KB at this rate, so the same load is 6,193 reads and 12,386
messages a second. The 8 ms window still cut messages by 87% (to 1,661/s), but main's CPU went from
7.3 s to 7.8 s and the loop max was already 20 ms, so on Linux the gain is on the renderer's side
(fewer dispatches and `term.write` calls per window), which was not measured.

The renderer's side of this was not measured, but each message is one `ipcRenderer` dispatch and one
`term.write` per window, and `ptyAck` traffic back scales with it. A window of a few milliseconds is
below a frame (16.7 ms), so a person sees no added delay; the first chunk after a quiet period can
still go at once so key echo stays immediate.

**P-2 (medium, ran): headless emulation runs on main and stalls it in bursts.**
`ScreenBuffers` keeps one `@xterm/headless` `Terminal` with 1,000 lines of scrollback per live pty
(`src/main/pty/screen.ts:27`, `116-126`) and writes every chunk to it (`ptyManager.ts:203`). The
emulator parses asynchronously in slices of about 12 ms per terminal, each scheduled on a timer, so
when N terminals have backlog they run back to back in one timers phase: 20 terminals filled at once
gave event-loop delay p50 202 ms and max 309 ms (Linux: 237 ms and 289 ms). In the live 20-pty run, the profile split main's
busy time (6.7 s of 17.3 s) as: xterm parsing and printing about 2.6 s (39%), UTF-8 decoding in
node-pty 0.68 s, garbage collection 0.48 s, serialization 0.6 s, flow control 0.2 s, the
terminal-reply regex 0.05 s. Memory is not the issue (0.5 MB per screen at 200x50); main-thread time
is. Main is also the thread that routes every window's input (ADR-0006's lesson), so these bursts
delay typing in every window.

**P-3 (low, read): hidden shell terminals still parse everything.** Shell terminals of every open tab
stay mounted and attached while hidden (`src/renderer/features/pane/ShellPane.tsx:53-70`), so each
receives and parses its pty's output in the renderer even when nobody can see it. Not measured;
measure before changing (P-2's worker would not help the renderer side).

**Checked and fine.** Chat pushes are field deltas at most every 120 ms since 1.44.3
(`EMIT_EVERY_MS`, `src/main/chat/chatSession.ts:17`). `ActiveTabsService.list` for 20 terminal tabs
took 3.4 to 5.2 ms per call under full load; it runs once per window per `activeTabsChanged`, at
most every 500 ms (`src/main/terminals/activityBroadcaster.ts`). A transcript page of 200 messages is
441 to 515 KB over IPC.

### 2.2 Memory footprint and scaling limits (main)

**Checked and fine.** Transcript reads are bounded: an offset index per file (LRU of 50,
`src/main/transcript/transcriptReader.ts:32`), pages of at most 16 MB read in 4 MB runs, lines over
1,000,000 characters skipped by length. Indexing the real 755 MB transcript took 829 ms streamed, and
a page from it 14.5 ms. The search index and topic digests live in SQLite files (FTS5), not in the
V8 heap: indexing 600 sessions peaked at 46 MB of heap, and the database is 12% of the library's
size because each session keeps at most 2 MB of text. Its query runs in a worker (ADR-0006); run on
the main thread the same two-word query took 590 ms, which is why that must not regress. Headless
screens are bounded at 1,000 lines (0.5 MB each). `ChatState.live` is capped at 200 messages
(`src/main/chat/protocol.ts:27`).

**M-1 (medium, ran): the usage totals re-parse grown files whole, and hold every entry.**
`TokenAggregator.compute` (`src/main/statusBar/claudeUsage/tokens.ts:69-88`) lists and stats every
transcript and, for any whose size or mtime changed, runs `parseFile` from byte 0
(`tokens.ts:84`, `173-210`), keeping one `UsageEntry` object (with a dedupe-key string) per
assistant message for six months. The files an agent is working in are exactly the ones that change
between polls, and they are the biggest.

- Real library: cold 5.8 s wall and 3.8 s CPU; 68,888 entries in 17.9 MB of heap. One grow of the
  755 MB transcript: 1.46 s CPU.
- Synthetic, 600 files: cold 1.37 s CPU; six agents appending three lines each to 20 to 50 MB files:
  418 ms CPU for the next poll; an unchanged poll 50 ms (600 `stat`s).
- Cadence: every `pollIntervalMinutes` (5), every `highUsagePollIntervalSeconds` (30) at or above
  the high-usage threshold, and once per signed-in account, since each account's refresh calls
  `aggregator.compute()` (`src/main/statusBar/claudeUsage/plugin.ts:229-236`) with no single-flight
  across accounts.

The loop stays responsive (readline yields; max 10 ms), so this is wasted main CPU and heap, not
jank. It grows linearly with the size of the active transcripts.

**M-2 (medium-low, ran): a resident's `read_session` loads the whole transcript.**
`KnowledgeService.read` (`src/main/knowledge/knowledgeService.ts:71-78`) calls `readLines`
(`115-128`), which renders every line of the file into an array and only then picks the tail or the
query matches. 50 MB: 124 ms wall, 164 ms CPU, heap peak 22 MB for the tail and 46 MB with a query.
Linear in file size, so about 2 s of main CPU for the 755 MB file, on every call Regent makes.

**M-3 (medium-low, ran): chat's stdout buffer is quadratic in line length.**
`ChatSession.read` (`src/main/chat/chatSession.ts:278-292`) appends each chunk to `this.buffer` and
searches for a newline from its start, so a line delivered in k chunks is scanned and flattened k
times. `parseLine` (`src/main/chat/protocol.ts:31-40`) has no size cap. Same algorithm, measured on
one line in 64 KB chunks:

| Line | Today: CPU / heap peak | Resuming the scan: CPU / heap peak |
| --- | --- | --- |
| 2 MB | 12.6 ms / 22 MB | 1.3 ms / 18 MB |
| 8 MB | 88 ms / 82 MB | 4 ms / 47 MB |
| 32 MB | 1,151 ms / 544 MB | 15 ms / 198 MB |

A pasted image is a multi-megabyte line, so this is realistic at the low end.

### 2.3 Multi-agent memory resilience and OOM survival

**Checked and fine.** On Linux each long-lived child runs in its own systemd scope with
`oom_score_adj` 500 (ADR-0025), kill causes are classified, residents are restarted and Regent is
warned at 20% memory pressure (`docs/architecture/memory-resilience.md`). `PtyManager.killAll`
ended 20 busy ptys in 12 to 17 ms and left no direct child.

**R-1 (high, ran): tool commands an agent started outlive every kill path.**
Observed directly: this audit's own Bash calls run under Claude Code 2.1.346 as session leaders of
their own (`ps` stat `Ss`, pgid equal to their pid, not claude's). Inside an Apiary pty, claude is
the session leader of the pty; its tool commands are not in its process group. Apiary's kills:

- `PtyManager.kill` sends node-pty's default signal to the shell's pid only
  (`src/main/pty/ptyManager.ts:425-435`); `killAndWait` escalates to `process.kill(-pid, 'SIGKILL')`,
  claude's group only (`ptyManager.ts:467-476`).
- `spawnLoginShell`'s `signal`/`stop` send to `-pid` when detached (`src/main/exec/spawnLoginShell.ts:108-121`),
  again the agent's group only.

Reproduced with a stand-in agent that starts one child in a process group of its own (as Claude
Code does) and one that inherits the agent's group:

| Kill path | Own-group child | Same-group child |
| --- | --- | --- |
| `PtyManager.killAndWait` (exits on SIGHUP) | survives | killed |
| `PtyManager.killAndWait`, agent ignores SIGHUP (SIGKILL to `-pgid`) | survives | killed |
| `spawnLoginShell(...).stop()` (chat, resident) | survives | killed |

The table is the same on macOS and on Linux.

Whether claude kills its own tool commands when it gets SIGHUP or SIGTERM was not measured; it
cannot when it is SIGKILLed (the escalation path, an OOM kill, a crash of Apiary). On macOS nothing
owns a survivor at all. On Linux it keeps its scope alive, since the scope is not stopped when the
agent ends. A suite of vitest workers or a dev server left this way is exactly the memory that
drives a machine into pressure, and Apiary reports it under no session.

**Seen in the field (Linux, read-only).** On the maintainer's Ubuntu 26.04 work machine, Apiary had
been running for a day with 13 `apiary-*` scopes. One of them, a terminal scope started two days
earlier by the previous Apiary process, held a single process: a `python3 -m …` tool command in a
session of its own (its pgid and sid not claude's), reparented to systemd, 84 MB resident. Its
claude was gone and the scope was still active, a day after Apiary itself had been restarted. A
second such process, in a session of its own, sat inside a live chat's scope (a background task of a
running agent, which is expected). Nothing was signalled; both were left as found.

**The scope is the handle (Linux, ran).** On the same machine, with two `sleep`s of the reviewer's
own: `systemd-run --user --scope` started a leader that put one child in a new session (`setsid`),
as Claude Code does. SIGKILL to the leader left the child running and the scope `active`;
`systemctl --user kill --signal=SIGKILL <scope>` then ended the child and the scope went
`inactive`. No test process was left. So on Linux, T3.A can end everything an agent started with
one call and no process-tree snapshot.

**R-2 (high on macOS, ran + read): a crashed renderer stalls the agents it shows.**
`windowLifetimeWatcher` drops a window's attachments only on `destroyed` and `did-navigate`
(`src/main/windows/windowAttachments.ts:167-176`). A renderer that crashes or is killed for memory
emits `render-process-gone` and is neither destroyed nor navigated, and no file in `src/main`
listens for it. Its attachments stay; it never acknowledges again; `settle` pauses each of its ptys
at `PTY_HIGH_WATER` (1 MB, `windowAttachments.ts:100-111`); the kernel's pty buffer fills and the
agent blocks in `write`. Measured with the real `PtyManager`, coalescer and attachments, a window that
never acknowledges, and an agent writing 2 MB/s that records its own progress: main read 1,024 KB
and stopped; the agent wrote 1,353 KB and then wrote nothing for 8 s. Calling `detachWindow` (what a
crash handler would do) resumed it at once (6,212 KB two seconds later). The chat attachments
(`src/main/ipc/handlers/chat.ts:20`) share the watcher, so a dead window also keeps receiving chat
pushes.

On Linux reads are never paused (`PAUSES_READS` is false), and the same run confirms there is no
stall: the agent wrote 19 MB in 8 s and main read 13.1 MB of it, all of it sent to the window that
never acknowledges. So on Linux the cost is waste, not a hang: main keeps doing the work of sending
every byte to a dead window, its unacknowledged count grows without bound, and the window is never
reloaded. Hence high on macOS, medium on Linux.

**R-3 (medium, read): main watches the machine but not itself.** `memoryWatch` samples Apiary's
working set (`app.getAppMetrics()`, `src/main/app/memoryContainer.ts:21`) and the children's, but
nothing records main's V8 heap against its limit or the renderers' growth per window, which is the
other way to lose Apiary (the memory-resilience doc's "Limits" names it). Electron's main heap limit
is V8's default for the machine; there is no warning before it is reached.

### 2.4 Crash recovery and remote stability

**Checked and fine.** Every persisted JSON file is written through `JsonStore` with a temp file,
`fsync` and rename (`src/main/fs/atomicWrite.ts`); the window layout is debounced 500 ms
(`src/main/windows/sessionLayoutStore.ts:76-96`). The background service unit has
`Restart=on-failure` and `RestartSec=10` (`src/main/update/backgroundService.ts:17-19`), which
includes a SIGKILL. The remote client reconnects with backoff 1, 2, 5, 10 s, then every 30 s
(`src/main/remote/remoteClientService.ts:88-90`), the tunnel uses `ServerAliveInterval=15` and
`ServerAliveCountMax=3` (`src/main/remote/sshCommand.ts:57`), frames are capped at 64 MB
(`src/main/remote/frames.ts:17`), and the resident MCP server caps a request body at 1 MB
(`src/main/mcp/httpServer.ts:8`).

**X-1 (medium-low, read): the remote server queues without bound while congested.**
When `socket.write` reports a full buffer, `ptyData` is dropped and resynced on `drain`, but every
other message, chat pushes included, is still written (`src/main/remote/remoteServer.ts:231-252`).
Over a slow tunnel with streaming chats, the socket's write buffer in main grows until the link
recovers or ssh gives up. Not measured.

### 2.5 Additional discoveries

**D-1 (high on macOS, ran): the pty descriptor leak is node-pty's, and reaches the whole Mac.**
Linux is not affected: on Linux the same `PtyManager` run went from 36 descriptors to 37 and stayed
there over three rounds with no `/dev/ptmx` held, and raw node-pty 1.1.0 and 1.2.0-beta.19 both
stayed flat (18 to 19). Linux allows 4,096 ptys (`kernel.pty.max`); the work machine had 11 in use.
Counted with `lsof -p` around pty lifetimes:

| Run | Descriptors |
| --- | --- |
| `PtyManager`, 3 rounds of 20 ptys exiting on their own plus 20 killed | 21, 142, 262, 382 |
| Raw node-pty 1.1.0, 3 rounds of 20 that exit, then `gc()` | 21, 82, 142, 202 |
| Same, with `destroy()` or `_socket.destroy()` after exit | 21, 82, 142, 202 |
| Raw node-pty 1.2.0-beta.19 | 21, 22, 22, 22 |

The three kept per pty are `/dev/ptmx` (the master), a `(revoked)` slave and a `KQUEUE`. Electron
raises Apiary's own descriptor limit to about a million (measured from a launch at a soft limit of
256), so `EMFILE` is far off. The master is the problem: macOS allows `kern.tty.ptmx_max` = 511 ptys
system-wide, and a held master keeps its pair allocated. **Inferred, not run** (it would break every
terminal on the Mac): after about 500 terminals opened in one Apiary run, less those other apps
hold, no app can open a new terminal until Apiary quits. Every terminal open counts: resume in a
terminal, a bottom shell, an account switch's respawn, a chat resumed in a terminal. Chats and
residents use pipes (`spawnLoginShell`) and do not leak.

**D-2 (low, ran): the session watcher.** chokidar 6 on macOS uses FSEvents, so descriptors stayed at
21 with 600 and with 3,000 transcripts: no exhaustion there. On Linux chokidar uses inotify, and
it takes one watch per directory, not per file: 31 watches for 600 transcripts in 30 project folders,
151 for 3,000 in 150, with descriptors flat at 37. Ubuntu 26.04's default `max_user_watches` is
65,536 (the work machine's) and `max_user_instances` 128; the running Apiary there held 86 watches.
Exhaustion is not a risk at any realistic library size. `awaitWriteFinish` with a 500 ms stability threshold (`src/main/sessions/sessionWatcher.ts:54`)
reported nothing while 20 files were appended at 5 Hz for 10 s, and all 20 once the writing
stopped: a session written to continuously is not refreshed until it pauses. Cost while churning:
5.6% of a core (7.3% on Linux). Linux behaves the same: 0 events while writing, 20 at the end.

**D-3 (low, read): git polling.** The 5 s git-status poll runs per mounted pane in the focused window
(`src/renderer/state/focusedTick.ts`) and costs two spawns (`symbolic-ref`, `for-each-ref`,
`src/main/git/branchOps.ts:127-146`). Neither takes `index.lock`, so polling cannot collide with an
agent's commit. Two panes on the same worktree poll it twice; `GitService.status`
(`src/main/git/gitService.ts:130-135`) has no in-flight sharing, and `createExec`
(`src/main/exec/run.ts:44-60`) has no global cap on concurrent spawns.

**D-4 (low, read): synchronous logging.** The logger appends with `appendFileSync` per line on the
main thread (`src/main/log/logger.ts:168`). The volume is events only, rotation and the size budget
are in place, so this is noted, not planned.

**D-5 (low, ran): SQLite maintenance.** Nothing runs `VACUUM`, FTS5 `optimize` or a WAL checkpoint
limit. Measured growth is small (section 1), so no task is planned; re-measure at 5,000 sessions.

**D-6 (low, read): unbounded per-session maps.** `TranscriptService.taskRecords`
(`src/main/sessions/transcriptService.ts:47`) keeps a record for every session whose background tasks
were ever counted, for the life of the process. Small per entry; noted.

## 3. Parallel execution plan

### Rules for the coordinator

- Read `.claude/skills/agent-orchestration/SKILL.md` and run agents with `scripts/agents/run-agent.sh`.
  At most six agents at once. Make each track's worktree yourself from the working branch.
- **Tracks never touch `package.json`'s `version`, `package-lock.json`'s version fields or
  `CHANGELOG.md`.** Each track ends with a commit on its own branch and a short changelog entry in its
  report. The coordinator merges tracks one at a time and, for each, bumps the patch version
  (`npm version <x.y.z> --no-git-tag-version`) and adds that track's changelog section, so every
  merged change has its own version, as CLAUDE.md requires. The one exception is T1.1, which changes
  a dependency entry in `package.json` and `package-lock.json`; no other Wave 1 track touches either.
- Every track starts with a test that fails on the current code (the `testsFailOnBase` Stop hook),
  runs `trim-comments` on its branch before merge, and passes `npm run typecheck && npm run lint`.
- A track kills only processes it started, by pid or by a path inside its own worktree, never with a
  bare `pkill -f <tool>`. A track that spawns ptys or sleeps in tests kills them in `afterEach`.
- After each wave, re-run the benchmark (T1.0) on main and record before and after in the PR or the
  agent report.

Every track's file scope below is exclusive within its wave. "New" marks a file the track creates.

### Wave 1: quick wins and guardrails

Six tracks, all independent.

#### T1.0 Main-process stress benchmark

- **Objective:** make the appendix harness a permanent, re-runnable benchmark so every later track
  reports before and after. Acceptance: `node scripts/bench/mainStress.mjs <scenario>` runs each
  scenario of the appendix (except `real`, which reads the user's own library and stays opt-in behind
  `--real`) against a temp library it creates and deletes, and writes
  `bench-results/main-stress-<label>/<scenario>.json`.
- **Files:** `scripts/bench/mainStress.mjs` (new), `tests/fixtures/bench/mainStress.ts` (new),
  `tests/fixtures/bench/emitOutput.mjs` (new).
- **Spec:** port the appendix's `scenarios.ts`, `gen.mjs` and `emit.mjs`; bundle as
  `scripts/bench/libraryScale.mjs` does (the bundle under `test-results/`, the electron stand-in);
  take the library root from `os.tmpdir()` with a per-run folder removed in a `finally`; kill every
  pty it spawned in a `finally`. Do not add an npm script (`package.json` is T1.1's).
- **Verify:** `npm run build && node scripts/bench/mainStress.mjs ptyStress smoke` and
  `node scripts/bench/mainStress.mjs transcripts smoke` produce JSON; `npm run lint`.

#### T1.1 node-pty without the descriptor leak (D-1)

- **Objective:** a pty that has exited holds no descriptor. Acceptance: a test spawns 20 ptys through
  `PtyManager`, lets them exit, and finds the process's `/dev/ptmx` descriptors back at their starting
  count; it fails on node-pty 1.1.0 on macOS. On Linux it passes on both versions (measured) and
  stays as a guard.
- **Files:** `package.json` (the `node-pty` dependency line only), `package-lock.json`,
  `tests/integration/ptyDescriptors.test.ts` (new).
- **Spec:** move to the first node-pty release without the leak (1.2.0-beta.19 measured clean; prefer
  a stable 1.2.x if published by then, and record which). Check the Electron rebuild
  (`npm run rebuild:electron`), `scripts/fix-node-pty-permissions.mjs`, `npm run test:e2e:smoke`, and
  `npm run test:windows` if the conpty side changed. The test counts descriptors with `lsof -p` on
  macOS and by reading `/proc/self/fd` links on Linux, and is skipped elsewhere. If no fixed release
  is usable, stop and report; do not patch node-pty in `node_modules`.
- **Verify:** `npm run test:integration -- tests/integration/ptyDescriptors.test.ts tests/integration/ptyManager.test.ts && npm run test:e2e:smoke`.

#### T1.2 A crashed window lets go of its ptys and comes back (R-2)

- **Objective:** a window whose renderer is gone releases its pty and chat attachments at once, and
  is reloaded. Acceptance: a unit test emits `render-process-gone` on a fake webContents and sees
  `onGone` called; a test with `WindowAttachments` and flow control shows a paused key resumed.
- **Files:** `src/main/windows/windowAttachments.ts`, `src/main/windows/caller.ts` (only if the
  event needs adding to `Caller`), `src/main/windows/windowManager.ts`,
  `tests/unit/windowAttachments.test.ts`, `tests/unit/windowCrash.test.ts` (new).
- **Spec:** in `windowLifetimeWatcher`, also call `onGone(id)` on `render-process-gone`. In
  `windowManager.ts`, on `render-process-gone` with a reason other than `clean-exit`, log it (scope
  `window`, reason and exit code, nothing else) and `reload()` the window once; a second crash within
  60 s leaves it alone and logs that. The reloaded renderer re-attaches as its views mount, and late
  views get snapshots, as today.
- **Verify:** `npm test -- tests/unit/windowAttachments.test.ts tests/unit/windowCrash.test.ts`.

#### T1.3 Coalesce pty output over a few milliseconds (P-1)

- **Objective:** busy ptys send at most one `ptyData` per pty per window every few milliseconds,
  with no delay added to an isolated chunk (key echo). Acceptance: with 100 chunks pushed over 8 ms,
  at most two flushes; a single chunk after quiet is flushed on the next `setImmediate`;
  `FLUSH_CAP` and the order of bytes unchanged.
- **Files:** `src/main/terminals/ptyDataCoalescer.ts`, `tests/unit/ptyDataCoalescer.test.ts`,
  `src/main/pty/CLAUDE.md` (the "Flow control" paragraph).
- **Spec:** leading edge on `setImmediate` when the pty has not flushed in the last `WINDOW_MS`
  (start at 8); otherwise schedule the flush for the end of the window. Keep `schedule` injectable,
  keep `dispose`. Inject a clock for the tests (`timing-via-fastest-run` forbids timed asserts).
- **Verify:** `npm test -- tests/unit/ptyDataCoalescer.test.ts tests/unit/windowAttachments.test.ts`;
  T1.0's `ptyStress` at 20 x 1 MB/s shows fewer than 3,000 `ptyData` messages a second on macOS and
  on Linux. Expect main's CPU to fall on macOS only (section 2.1); Linux's gain is the renderer's.

#### T1.4 Chat line buffering in linear time (M-3)

- **Objective:** reading one long stream-json line costs time and memory linear in its length.
  Acceptance: a test feeding a 16 MB line in 64 KB chunks counts newline searches proportional to the
  bytes delivered, not to bytes times chunks; parsing results unchanged for the existing chat tests.
- **Files:** `src/main/chat/chatSession.ts`, `tests/unit/chatSessionRead.test.ts` (new).
- **Spec:** keep the unterminated line as an array of parts plus its length; search for `\n` only in
  the new chunk; join once per complete line. Do not cap line length (a pasted image is a legitimate
  long line); a line over 64 MB may be dropped with a log line naming its length.
- **Verify:** `npm test -- tests/unit/chatSessionRead.test.ts tests/unit/chatProtocol.test.ts && npm run test:integration -- tests/integration/chatManager.test.ts tests/integration/chatStartMode.test.ts`.

#### T1.5 The remote server bounds what it queues (X-1)

- **Objective:** while the socket is congested, main holds at most one pending chat state per
  session per window and never more than a fixed number of bytes. Acceptance: a test with a socket
  that reports congestion sees repeated `chatChanged` for one session collapsed to the newest, and a
  connection closed (and the client reconnecting) once `socket.writableLength` passes the cap.
- **Files:** `src/main/remote/remoteServer.ts`, `tests/integration/remoteServer.test.ts`.
- **Spec:** while congested, hold the newest `chatChanged` per (window, session) instead of writing it
  and send the held ones on `drain`, as `ptyData` is resynced; keep `result` and lifecycle events
  unconditional. Close the connection when `writableLength` exceeds 32 MB.
- **Verify:** `npm run test:integration -- tests/integration/remoteServer.test.ts tests/integration/remoteConnection.test.ts`.

### Wave 2: data paths, IPC and buffer bounds

Five tracks, independent of each other; they depend on Wave 1 only for T1.0's numbers.

#### T2.1 Incremental usage totals (M-1)

- **Objective:** a poll costs work proportional to what was appended, and the totals hold aggregates,
  not one object per message. Acceptance: after the first compute, appending three lines to a 20 MB
  transcript re-reads only those bytes (counted with an injected reader); a shrunk or rewritten file
  is read again from 0; two concurrent `compute()` calls run one pass; totals equal today's on the
  existing fixtures.
- **Files:** `src/main/statusBar/claudeUsage/tokens.ts`, `tests/unit/claudeUsage.test.ts`,
  `tests/unit/claudeUsageTokens.test.ts` (new), `src/main/statusBar/CLAUDE.md`.
- **Spec:** per file keep `{ size, mtimeMs, offset, endsWithNewline }` as `TranscriptReader` does and
  read from `offset` when the file only grew. Keep dedupe across files (resumed and forked sessions
  repeat history), but store compact keys and per-day, per-month, per-model sums for the window, not
  `UsageEntry` objects. Single-flight `compute()` inside the aggregator, so `plugin.ts` needs no
  change.
- **Verify:** `npm test -- tests/unit/claudeUsage.test.ts tests/unit/claudeUsageTokens.test.ts tests/unit/claudeUsageLimitHits.test.ts tests/unit/claudeUsageAccounts.test.ts`;
  T1.0 `tokens` shows the after-append pass under 50 ms.

#### T2.2 Bounded `read_session` (M-2)

- **Objective:** reading the tail of a session or the matches of a query costs memory bounded by
  `maxChars` and the matches kept, not by the file. Acceptance: for a 50 MB fixture, the tail read
  touches at most the last few MB (counted reads), and a query read keeps at most `BEST_MATCHES`
  windows; output identical to today's on `tests/unit/knowledge/knowledgeService.test.ts`.
- **Files:** `src/main/knowledge/knowledgeService.ts`, `src/main/knowledge/readWindow.ts` (new),
  `tests/unit/knowledge/knowledgeService.test.ts`, `tests/unit/knowledge/readWindow.test.ts` (new),
  `src/main/knowledge/CLAUDE.md`.
- **Spec:** tail: read backwards from the end in 1 MB steps with `forEachLine` ranges
  (`src/main/transcript/jsonlLines.ts`) until `maxChars` of rendered lines are held. Query: one
  forward pass keeping the top `BEST_MATCHES` scored lines and a ring of `CONTEXT_LINES` before each,
  then collect the lines after. Topic: read only the topic's line range. Skip lines over
  `MAX_LINE_CHARS` as `renderLine` already does.
- **Verify:** `npm test -- tests/unit/knowledge && npm run test:integration -- tests/integration/knowledge`.

#### T2.3 Shorter main-thread holds in the search indexer (search rows in the scorecard)

- **Objective:** indexing never holds the loop longer than about 20 ms. Acceptance: a test counts
  that a session written with N chunks is committed in transactions of at most a fixed number of
  chunks, with a yield between them, and that the index content is identical.
- **Files:** `src/main/search/indexer.ts`, `src/main/search/searchIndex.ts`,
  `tests/unit/indexer.test.ts`, `src/main/search/CLAUDE.md`.
- **Spec:** split `SearchIndex.write` for a reset into a delete-and-first-batch transaction and
  follow-up insert batches, yielding (`yieldToLoop`) between batches, so a reader never sees a
  session half-deleted; or keep one transaction and cap its size per pass with the rest on the next
  pass. Keep the query in the worker.
- **Verify:** `npm test -- tests/unit/indexer.test.ts tests/unit/searchLoad.test.ts tests/unit/jsonlCorpus.indexer.test.ts`;
  T1.0 `search` shows the first pass's loop max under 30 ms.

#### T2.4 Git status shared per folder (D-3)

- **Objective:** concurrent status requests for one folder spawn git once. Acceptance: two panes on
  one worktree asking within the same tick cause two spawns in total (one `symbolic-ref`, one
  `for-each-ref`), counted with the injected exec.
- **Files:** `src/main/git/gitService.ts`, `tests/unit/gitService.test.ts`.
- **Spec:** an in-flight map keyed by real path; no TTL beyond the in-flight promise, so a checkout is
  still seen on the next poll. State "Invalidated by: settling" on the field
  (`tests/unit/architecture/cacheInvalidation.test.ts`).
- **Verify:** `npm test -- tests/unit/gitService.test.ts tests/unit/architecture/cacheInvalidation.test.ts`.

#### T2.5 The watcher reports a session that is written continuously (D-2)

- **Objective:** a transcript appended to without pause is refreshed at least every few seconds.
  Acceptance: with the injected `watch`, a file reporting `change` every 200 ms for 10 s produces
  `onChange` calls at least every 3 s (fake timers), not one at the end.
- **Files:** `src/main/sessions/sessionWatcher.ts`, `tests/unit/sessionWatcher.test.ts`.
- **Spec:** drop `awaitWriteFinish` (the readers already handle a partial last line) and add a
  `maxWaitMs` (3,000) to the existing debounce. On Linux, log at start how many folders are watched
  (one inotify watch each; D-2 measured the headroom, so no limit handling is needed).
- **Verify:** `npm test -- tests/unit/sessionWatcher.test.ts`; `npm run test:e2e -- tests/e2e/import.spec.ts --project=parallel --no-deps`.

### Wave 3: process isolation, OOM resilience and the screen worker

Three tracks; T3.A and T3.B both concern ptys, so their files are split by function, and they must
not edit each other's files.

#### T3.A Reap an agent's whole tree on every kill (R-1)

- **Objective:** ending an agent ends everything it started, including commands in their own session
  or process group. Acceptance: the three cases of R-1's table, as integration tests, leave no
  survivor; a process that left the tree on purpose (`launchDetached`, VS Code) is not touched.
- **Files:** `src/main/exec/processTree.ts` (new), `src/main/exec/processIsolation.ts`,
  `src/main/exec/spawnLoginShell.ts`, `src/main/pty/ptyManager.ts` (only `kill`, `killAndWait`,
  `killAll` and the `onExit` handler), `tests/unit/processTree.test.ts` (new),
  `tests/integration/processKill.test.ts`, `docs/architecture/memory-resilience.md`.
- **Spec:** `processTree.descendants(pid)` from one `ps -A -o pid=,ppid=,pgid=` (macOS and Linux) via
  `createExec`. Before signalling an agent, snapshot its descendants and their process groups; after
  it exits (or on the escalation), SIGTERM then SIGKILL each recorded group that still exists and is
  not Apiary's. On Linux, when the child has a scope, `systemctl --user kill --signal=SIGKILL <unit>`
  ends the whole cgroup, which needs no snapshot (measured on Ubuntu 26.04, section 2.3); keep the
  snapshot as the fallback for macOS and for a child without a scope. Run the reap in `killAll` on
  quit too, bounded by its existing timeout. At start on Linux, find `apiary-*` scopes left by an
  earlier Apiary process (the field case in section 2.3) and log each one's age, process count and
  memory; do not stop them, since what they hold is the user's to decide. Log counts only, never
  command lines.
- **Verify:** `npm test -- tests/unit/processTree.test.ts tests/unit/processIsolation.test.ts tests/unit/spawnLoginShell.test.ts && npm run test:integration -- tests/integration/processKill.test.ts tests/integration/ptyManager.test.ts`.

#### T3.B Headless screens in a worker thread (P-2)

- **Objective:** terminal emulation no longer runs on main. Acceptance: T1.0 `screens` with 20
  terminals catching up shows main's event-loop max under 30 ms, and `ptyStress` shows main CPU down
  by at least a third against the Wave 1 result; `tests/unit/screenSnapshot.test.ts` passes
  unchanged; the activity classifier's answers on its fixtures are unchanged.
- **Files:** `src/main/pty/screen.ts`, `src/main/pty/screenWorker.ts` (new),
  `src/main/pty/screenClient.ts` (new), `electron.vite.config.ts` (the worker entry, beside
  `searchWorker`), `tests/unit/screenWorker.test.ts` (new), `src/main/pty/CLAUDE.md`,
  `docs/adr/0027-terminal-emulation-runs-in-a-worker-thread.md` (new), `docs/adr/README.md`.
- **Spec:** keep `ScreenBuffers`' public shape so `ptyManager.ts` does not change. Writes are posted
  to one worker that owns every `Terminal` (batched per pty per flush). The worker posts each dirty
  pty's plain screen and typed input back at most every 100 ms; `read()` and `typedInput()` answer
  from that cache synchronously (their callers already reason about time, see
  `src/shared/activity.ts`); `snapshot()` is a request and reply. If the worker cannot start, fall
  back to in-process emulation and log it, as the search worker does (ADR-0006). Write an ADR for
  the move.
- **Verify:** `npm test -- tests/unit/screenSnapshot.test.ts tests/unit/screenWorker.test.ts && npm run test:integration -- tests/integration/ptyManager.test.ts && npm run test:e2e:smoke`.

#### T3.C Main watches its own heap (R-3)

- **Objective:** the memory log shows main's heap and each window's memory, and Regent is told before
  main's heap nears its limit. Acceptance: a unit test with injected heap statistics at 85% of the
  limit raises one warning per cooldown, under the existing `[Apiary memory]` channel.
- **Files:** `src/main/exec/memoryWatch.ts`, `src/main/app/memoryContainer.ts`,
  `tests/unit/memoryWatch.test.ts`.
- **Spec:** add `mainHeap: { usedMb, limitMb }` (from `v8.getHeapStatistics()`, injected) and
  per-window working set (`app.getAppMetrics()` by type) to each sample; warn at 85% of
  `heap_size_limit` with the same cooldown as pressure warnings. No change to the scope logic.
- **Verify:** `npm test -- tests/unit/memoryWatch.test.ts tests/unit/desk/memoryDesk.test.ts`.

### Not planned, and why

- Hidden shell terminals parsing output in the renderer (P-3): measure the renderer first (a
  `bench:load` run with recordings) before choosing between detaching hidden views and buffering.
- Synchronous logging (D-4), SQLite maintenance (D-5), `taskRecords` (D-6), a global spawn cap (D-3):
  no measured harm; re-measure at 5,000 sessions with T1.0.

## Appendix: the benchmark harness

Four files in one temporary folder (`<bench>` below; `<repo>` is the checkout). Build with
`node build.mjs`, generate the library with `node gen.mjs <bench>/lib 590 6 4`, then run each scenario
in its own process:

```sh
NODE_PATH=<repo>/node_modules node --expose-gc scenarios.bundle.cjs <scenario>
```

Scenarios: `transcripts`, `search`, `searchChurn`, `tokens`, `real` (reads `~/.claude/projects`,
read-only, reports counts and times only), `knowledgeRead`, `screens`, `ptyStress` (`N`, `RATE` in
KB/s, `FLUSH_MS` for a coalescing window), `fdCycles`, `orphans`, `stall`, `watcher`, `chatLine`.
The raw node-pty leak check was a separate 15-line script: spawn 20 `/bin/sleep 0.5` with
`node-pty`, wait 2.5 s, `gc()`, count `lsof -p` lines, three rounds, with `NODE_PATH` pointing at
node-pty 1.1.0 or 1.2.0-beta.19.

<details>
<summary><code>build.mjs</code></summary>

```js
import { build } from '<repo>/node_modules/esbuild/lib/main.js'
const repo = '<repo>'
await build({
  entryPoints: [new URL('./scenarios.ts', import.meta.url).pathname],
  outfile: new URL('./scenarios.bundle.cjs', import.meta.url).pathname,
  bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  external: ['better-sqlite3', 'node-pty'],
  nodePaths: [`${repo}/node_modules`],
  alias: { '@shared': `${repo}/src/shared` },
  logLevel: 'error',
  plugins: [{
    name: 'electron-stand-in',
    setup(b) {
      b.onResolve({ filter: /^electron(-updater)?$/ }, (args) => ({ path: args.path, namespace: 'stand-in' }))
      b.onLoad({ filter: /.*/, namespace: 'stand-in' }, () => ({
        loader: 'js',
        contents: 'const inert = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : inert), apply: () => undefined, construct: () => ({}) }); module.exports = inert',
      }))
    },
  }],
})
```

</details>

<details>
<summary><code>emit.mjs</code> (the high-output agent stand-in)</summary>

```js
import { writeFileSync } from 'node:fs'
const [kbps = '1024', seconds = '10', progress] = process.argv.slice(2)
const line = (i) => `\x1b[2m${String(i).padStart(6)}\x1b[0m \x1b[36m⎿\x1b[0m  PASS tests/unit/worker-${i % 97}.test.ts (${i % 1000} ms) ${'·'.repeat(60)}\r\n`
const perTick = Math.max(1, Math.round((Number(kbps) * 1024) / 50 / line(0).length))
let i = 0, written = 0
const end = Date.now() + Number(seconds) * 1000
const tick = () => {
  if (Date.now() > end) process.exit(0)
  let s = ''
  for (let k = 0; k < perTick; k++) s += line(i++)
  process.stdout.write(s)
  written += Buffer.byteLength(s)
  setTimeout(tick, 20)
}
if (progress) setInterval(() => { writeFileSync(progress, String(written)) }, 100)
tick()
```

</details>

<details>
<summary><code>gen.mjs</code> (the synthetic library)</summary>

```js
// Synthetic Claude Code library: N sessions of realistic JSONL under <root>/projects/<slug>/<uuid>.jsonl.
// usage: node gen.mjs <root> <smallSessions> <mb20Count> <mb50Count>
import { mkdirSync, openSync, writeSync, closeSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [root, smallArg, m20Arg, m50Arg] = process.argv.slice(2)
const SMALL = Number(smallArg ?? 590), M20 = Number(m20Arg ?? 6), M50 = Number(m50Arg ?? 4)
const projects = join(root, 'projects')
let seed = 42
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
const pick = (a) => a[Math.floor(rnd() * a.length)]
const WORDS = 'deploy pipeline merge request worktree branch rebase indexer transcript session regent digest search query sqlite electron renderer preload contract handler coalescer terminal pty scrollback snapshot activity resident schedule playbook account privacy consent migration settings layout window tab chat stream protocol token usage limit memory pressure scope systemd oomd kill orphan watcher chokidar inotify descriptor flush backpressure latency throughput benchmark heap garbage collector'.split(' ')
const sentence = (n) => { let s = []; for (let i = 0; i < n; i++) s.push(pick(WORDS)); if (rnd() < 0.05) s.push(`!${Math.floor(rnd() * 3000)}`); if (rnd() < 0.05) s.push(`#${Math.floor(rnd() * 500)}`); return s.join(' ') }
const uuid = (i, j) => `${(i >>> 0).toString(16).padStart(8, '0')}-${(j & 0xffff).toString(16).padStart(4, '0')}-4000-8000-${Math.floor(rnd() * 2 ** 40).toString(16).padStart(12, '0')}`
const now = Date.now()

function* lines(sessionId, cwd, targetBytes) {
  let bytes = 0, k = 0
  let t = now - 20 * 86400_000 + Math.floor(rnd() * 15 * 86400_000)
  while (bytes < targetBytes) {
    k++; t += 1000 + Math.floor(rnd() * 20000)
    const ts = new Date(Math.min(t, now - 1000)).toISOString()
    const base = `"uuid":"${uuid(k, k)}","sessionId":"${sessionId}","cwd":${JSON.stringify(cwd)},"timestamp":"${ts}","gitBranch":"feature/x"`
    let line
    const r = rnd()
    if (r < 0.2) line = `{"type":"user",${base},"message":{"role":"user","content":${JSON.stringify(sentence(10 + Math.floor(rnd() * 60)))}}}`
    else if (r < 0.6) {
      const tool = rnd() < 0.6 ? `,{"type":"tool_use","id":"toolu_${k}","name":"${pick(['Bash', 'Read', 'Edit', 'Grep'])}","input":{"command":${JSON.stringify(sentence(8))}}}` : ''
      line = `{"type":"assistant",${base},"requestId":"req_${k}","message":{"id":"msg_${sessionId.slice(0, 8)}_${k}","model":"${pick(['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'])}","role":"assistant","content":[{"type":"text","text":${JSON.stringify(sentence(20 + Math.floor(rnd() * 120)))}}${tool}],"usage":{"input_tokens":${Math.floor(rnd() * 5000)},"output_tokens":${Math.floor(rnd() * 2000)},"cache_read_input_tokens":${Math.floor(rnd() * 90000)},"cache_creation_input_tokens":${Math.floor(rnd() * 8000)}}}}`
    } else {
      const out = Array.from({ length: 10 + Math.floor(rnd() * 70) }, () => sentence(12)).join('\n')
      line = `{"type":"user",${base},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_${k - 1}","content":${JSON.stringify(out)}}]}}`
    }
    bytes += line.length + 1
    yield line
  }
}

function writeSession(i, targetBytes) {
  const slug = `-Users-bench-work-project-${i % 30}`
  const dir = join(projects, slug)
  mkdirSync(dir, { recursive: true })
  const sessionId = `${i.toString(16).padStart(8, '0')}-0000-4000-8000-${i.toString(16).padStart(12, '0')}`
  const file = join(dir, `${sessionId}.jsonl`)
  const fd = openSync(file, 'w')
  let buf = []
  let held = 0
  for (const l of lines(sessionId, `/Users/bench/work/project-${i % 30}`, targetBytes)) {
    buf.push(l); held += l.length
    if (held > 4 << 20) { writeSync(fd, buf.join('\n') + '\n'); buf = []; held = 0 }
  }
  if (buf.length) writeSync(fd, buf.join('\n') + '\n')
  closeSync(fd)
  return { sessionId, file, bytes: targetBytes }
}

const manifest = { root, projects, small: [], m20: [], m50: [] }
let i = 0
for (let n = 0; n < M50; n++) manifest.m50.push(writeSession(i++, 50 * 1024 * 1024))
for (let n = 0; n < M20; n++) manifest.m20.push(writeSession(i++, 20 * 1024 * 1024))
for (let n = 0; n < SMALL; n++) manifest.small.push(writeSession(i++, 20_000 + Math.floor(rnd() * 800_000)))
writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
console.log(`wrote ${i} sessions under ${projects}`)
```

</details>

<details>
<summary><code>scenarios.ts</code> (every scenario)</summary>

```ts
// Benchmarks of Apiary's real main-process modules under plain Node. Each scenario runs in its own
// process (run.mjs) so RSS/heap figures are not polluted by the previous one.
import { appendFileSync, readFileSync, statSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import { serialize } from 'node:v8'
import { TranscriptReader } from '<repo>/src/main/transcript/transcriptReader'
import { SearchIndex } from '<repo>/src/main/search/searchIndex'
import { runIndexPass } from '<repo>/src/main/search/indexer'
import { TokenAggregator } from '<repo>/src/main/statusBar/claudeUsage/tokens'
import { KnowledgeService } from '<repo>/src/main/knowledge/knowledgeService'
import { ScreenBuffers } from '<repo>/src/main/pty/screen'
import { PtyManager } from '<repo>/src/main/pty/ptyManager'
import { PtyDataCoalescer } from '<repo>/src/main/terminals/ptyDataCoalescer'
import { WindowAttachments, type SendTarget } from '<repo>/src/main/windows/windowAttachments'
import { ActiveTabsService } from '<repo>/src/main/terminals/activeTabsService'
import { SessionWatcher } from '<repo>/src/main/sessions/sessionWatcher'
import { spawnLoginShell } from '<repo>/src/main/exec/spawnLoginShell'
import { IPC } from '@shared/ipc/contract'

declare const gc: () => void
const BENCH = '<bench>'
interface Manifest { projects: string; small: Entry[]; m20: Entry[]; m50: Entry[] }
interface Entry { sessionId: string; file: string; bytes: number }
const manifest = (): Manifest => JSON.parse(readFileSync(join(BENCH, 'lib/manifest.json'), 'utf8')) as Manifest
const all = (m: Manifest): Entry[] => [...m.m50, ...m.m20, ...m.small]
const mb = (n: number): number => Math.round((n / 1048576) * 10) / 10
const ms = (n: number): number => Math.round(n * 10) / 10
const sleep = (t: number): Promise<void> => new Promise((r) => { setTimeout(r, t) })

/** Peak RSS/heap sampled every 20 ms plus event-loop delay, around `fn`. */
async function measure<T>(fn: () => Promise<T>): Promise<{ value: T; wallMs: number; cpuMs: number; peakRssMb: number; peakHeapMb: number; eld: { p50: number; p99: number; max: number } }> {
  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable()
  let peakRss = 0, peakHeap = 0
  const sample = (): void => { const m = process.memoryUsage(); peakRss = Math.max(peakRss, m.rss); peakHeap = Math.max(peakHeap, m.heapUsed) }
  const timer = setInterval(sample, 20)
  const cpu0 = process.cpuUsage(); const t0 = performance.now()
  const value = await fn()
  const wallMs = performance.now() - t0; const cpu = process.cpuUsage(cpu0)
  sample(); clearInterval(timer); h.disable()
  return { value, wallMs: ms(wallMs), cpuMs: ms((cpu.user + cpu.system) / 1000), peakRssMb: mb(peakRss), peakHeapMb: mb(peakHeap), eld: { p50: ms(h.percentile(50) / 1e6), p99: ms(h.percentile(99) / 1e6), max: ms(h.max / 1e6) } }
}
const heapNow = (): number => { gc(); gc(); return process.memoryUsage().heapUsed }
const fds = (): number => Number(execFileSync('/bin/sh', ['-c', `lsof -p ${process.pid} 2>/dev/null | wc -l`]).toString().trim()) - 1

const scenarios: Record<string, () => Promise<unknown>> = {
  /** The search DB under 30 rounds of appends to the ten big sessions (each trimmed to its 2 MB budget), with a reader connection open like the worker's. */
  async searchChurn() {
    const m = manifest(); const db = join(BENCH, 'search.db')
    const idx = new SearchIndex(db)
    // eslint-disable-next-line
    const Database = require('better-sqlite3'); const reader = new Database(db, { readonly: true })
    const sessions = all(m).map((e) => ({ sessionId: e.sessionId, file: e.file }))
    const size = (f: string): number => { try { return statSync(f).size } catch { return 0 } }
    const stats = (): unknown => { const pages = reader.pragma('page_count', { simple: true }) as number; const free = reader.pragma('freelist_count', { simple: true }) as number; return { dbMb: mb(size(db)), walMb: mb(size(`${db}-wal`)), freePct: Math.round((100 * free) / pages) } }
    const before = stats()
    const extra = readFileSync(m.small[2].file, 'utf8').slice(0, 1_000_000).replace(/\n[^\n]*$/, '\n')
    const passes: number[] = []
    for (let r = 0; r < 30; r++) {
      for (const e of [...m.m20, ...m.m50]) appendFileSync(e.file, extra)
      reader.prepare('SELECT count(*) FROM indexed').get()
      const t = performance.now(); await runIndexPass(idx, sessions); passes.push(ms(performance.now() - t))
    }
    const after = stats()
    reader.close(); idx.close()
    return { before, afterThirtyRounds: after, appendedMbPerRound: mb(extra.length * 10), passMs: { first: passes[0], last: passes.at(-1), max: Math.max(...passes) } }
  },

  /** Descriptors across spawn/exit cycles: 20 ptys that exit on their own, then 20 killed, three rounds each. */
  async fdCycles() {
    const pty = new PtyManager(); const out: unknown[] = [{ start: fds() }]
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) pty.spawn({ id: `exit-${round}-${i}`, cwd: BENCH, command: 'exec sleep 1', tui: false })
      await sleep(4000)
      const exited = fds()
      for (let i = 0; i < 20; i++) pty.spawn({ id: `kill-${round}-${i}`, cwd: BENCH, command: 'exec sleep 60', tui: false })
      await sleep(1500); await pty.killAll(); await sleep(3000)
      out.push({ round, afterNaturalExit: exited, afterKillAll: fds() })
    }
    const types = execFileSync('/bin/sh', ['-c', `lsof -p ${process.pid} | awk 'NR>1{print $5}' | sort | uniq -c`]).toString()
    return { cycles: out, byType: types.trim().split('\n').map((l) => l.trim()) }
  },

  /** Read-only timings on the maintainer's real ~/.claude/projects: counts and times only, no content kept. */
  async real() {
    const projects = join(process.env.HOME ?? '', '.claude/projects')
    const base = heapNow()
    const agg = new TokenAggregator(projects)
    const cold = await measure(() => agg.compute())
    const retained = heapNow() - base
    const cache = (agg as unknown as { fileCache: Map<string, { entries: unknown[] }> }).fileCache
    const entries = [...cache.values()].reduce((s, f) => s + f.entries.length, 0)
    const biggest = readdirSync(projects).flatMap((d) => { try { return readdirSync(join(projects, d)).filter((f) => f.endsWith('.jsonl')).map((f) => join(projects, d, f)) } catch { return [] } })
      .map((f) => ({ f, size: statSync(f).size })).sort((a, b) => b.size - a.size)[0]
    const r = new TranscriptReader()
    const index = biggest === undefined ? null : await measure(() => r.indexTranscript(biggest.f))
    const page = biggest === undefined ? null : await measure(() => r.readTranscriptPage(biggest.f))
    // What one grow of the biggest file costs the usage totals: parse it again from byte 0.
    const reparse = biggest === undefined ? null : await measure(async () => { cache.delete(biggest.f); return agg.compute() })
    return { files: cache.size, usageEntries: entries, retainedHeapMb: mb(retained), cold: { ...cold, value: undefined }, biggestFileMb: mb(biggest?.size ?? 0), indexBiggest: index && { ...index, value: undefined, lines: index.value.offsets.length }, pageBiggest: page && { ...page, value: undefined }, tokenReparseOfBiggest: reparse && { ...reparse, value: undefined } }
  },

  /** Line-offset index + first page + a full find scan of one 50 MB and one 20 MB transcript. */
  async transcripts() {
    const m = manifest(); const out: Record<string, unknown> = {}
    for (const [label, e] of [['50MB', m.m50[0]], ['20MB', m.m20[0]]] as const) {
      const r = new TranscriptReader(); const before = heapNow()
      const index = await measure(() => r.indexTranscript(e.file))
      const retained = heapNow() - before
      const page = await measure(() => r.readTranscriptPage(e.file))
      const find = await measure(() => r.findInTranscript(e.file, 'zz-not-there', null))
      const pagePayload = serialize(page.value).length
      out[label] = { lines: index.value.offsets.length, index: { ...index, value: undefined }, indexRetainedMb: mb(retained), page: { ...page, value: undefined, messages: page.value.messages.length, ipcBytes: pagePayload }, findChunk: { ...find, value: undefined, cursor: find.value.cursor } }
    }
    return out
  },

  /** The search indexer over the whole library, then an incremental pass after appends. */
  async search() {
    const m = manifest(); const db = join(BENCH, 'search.db')
    const idx = new SearchIndex(db)
    const sessions = all(m).map((e) => ({ sessionId: e.sessionId, file: e.file }))
    const totalBytes = sessions.reduce((s, e) => s + statSync(e.file).size, 0)
    const first = await measure(() => runIndexPass(idx, sessions))
    const dbBytes = statSync(db).size + (() => { try { return statSync(`${db}-wal`).size } catch { return 0 } })()
    for (const e of [...m.m20, ...m.m50]) appendFileSync(e.file, readFileSync(m.small[0].file, 'utf8').slice(0, 200_000).replace(/\n[^\n]*$/, '\n'))
    const incremental = await measure(() => runIndexPass(idx, sessions))
    const unchanged = await measure(() => runIndexPass(idx, sessions))
    const query = await measure(async () => idx.search('pipeline worktree'))
    const prefix = await measure(async () => idx.search('pip'))
    const refs = await measure(async () => idx.sessionsWithRefs([{ kind: 'mr', value: '1234' }] as never))
    idx.close()
    return { sessions: sessions.length, libraryMb: mb(totalBytes), firstPass: { ...first, value: first.value, mbPerSec: ms(mb(totalBytes) / (first.wallMs / 1000)) }, dbMb: mb(dbBytes), incrementalAfterAppends: incremental, unchangedPass: unchanged, ftsQueryOnMainThread: { ...query, value: query.value.length }, prefixQuery: { ...prefix, value: prefix.value.length }, refsLookup: { ...refs, value: refs.value.length } }
  },

  /** The Claude-usage token totals: cold, then after the active sessions grow, then unchanged. */
  async tokens() {
    const m = manifest(); const base = heapNow()
    const agg = new TokenAggregator(m.projects)
    const cold = await measure(() => agg.compute())
    const retained = heapNow() - base
    const cache = (agg as unknown as { fileCache: Map<string, { entries: unknown[] }> }).fileCache
    const entries = [...cache.values()].reduce((s, f) => s + f.entries.length, 0)
    const unchanged = await measure(() => agg.compute())
    // Six "agents" each append one turn to the big transcripts they are working in.
    for (const e of [...m.m20, ...m.m50.slice(0, 2)]) appendFileSync(e.file, readFileSync(m.small[1].file, 'utf8').split('\n').slice(0, 3).join('\n') + '\n')
    const afterAppend = await measure(() => agg.compute())
    return { files: cache.size, usageEntries: entries, retainedHeapMb: mb(retained), bytesPerEntry: Math.round(retained / Math.max(1, entries)), cold: { ...cold, value: undefined }, unchanged: { ...unchanged, value: undefined }, afterSixAppendsOf3Lines: { ...afterAppend, value: undefined } }
  },

  /** A resident's read_session on a 50 MB transcript (KnowledgeService.read). */
  async knowledgeRead() {
    const m = manifest(); const e = m.m50[1]
    const ks = new KnowledgeService({
      store: { getSession: () => ({ filePath: e.file }) as never, visibleSessions: () => [] },
      search: { search: async () => [], sessionsWithRefs: () => [] } as never,
      knowledge: { topic: () => null } as never,
    })
    const base = heapNow()
    const tail = await measure(() => ks.read(e.sessionId as never, { maxChars: 20_000 }))
    const query = await measure(() => ks.read(e.sessionId as never, { maxChars: 20_000, query: 'oomd scrollback' }))
    return { fileMb: mb(statSync(e.file).size), baselineHeapMb: mb(base), tail: { ...tail, value: tail.value?.length }, query: { ...query, value: query.value?.length } }
  },

  /** 20 live headless screens (1,000 lines of scrollback) fed 3 MB of TUI output each. */
  async screens() {
    const sb = new ScreenBuffers(); const N = 20; const base = heapNow()
    const chunk = Array.from({ length: 400 }, (_, i) => `\x1b[38;5;${i % 200}m● Bash(npm test -- tests/unit/x${i}.test.ts)\x1b[0m\r\n  ⎿  ${'✓ passes a long line of output that fills the terminal width '.repeat(3)}\r\n`).join('')
    const fill = await measure(async () => {
      for (let p = 0; p < N; p++) { sb.resize(`p${p}`, 200, 50); for (let k = 0; k < Math.ceil(3_000_000 / chunk.length); k++) sb.write(`p${p}`, chunk) }
      await Promise.all(Array.from({ length: N }, (_, p) => sb.snapshot(`p${p}`)))
    })
    const retained = heapNow() - base
    const snap = await measure(() => sb.snapshot('p0'))
    const reads = await measure(async () => { for (let p = 0; p < N; p++) { sb.read(`p${p}`); sb.typedInput(`p${p}`) } })
    return { ptys: N, cols: 200, rows: 50, fill: { ...fill, value: undefined }, retainedHeapMb: mb(retained), perScreenMb: mb(retained / N), snapshot: { ...snap, value: undefined, bytes: snap.value?.data.length }, readAllScreensOnce: { ...reads, value: undefined } }
  },

  /** 20 real ptys streaming ~1 MB/s each through PtyManager, the coalescer, flow control and two fake windows; activity read every 500 ms. */
  async ptyStress() {
    const N = Number(process.env.N ?? 20), SECONDS = 15, RATE_KBPS = Number(process.env.RATE ?? 1024)
    const fdBase = fds()
    const pty = new PtyManager()
    const att = new WindowAttachments((wc) => windows.get(wc) ?? null)
    let ipcBytes = 0, ipcMsgs = 0, serializeMs = 0
    const windows = new Map<number, SendTarget>()
    for (const wc of [1, 2]) windows.set(wc, {
      isDestroyed: () => false,
      send: (_ch: string, ...args: unknown[]) => {
        const t = performance.now(); ipcBytes += serialize(args).length; serializeMs += performance.now() - t; ipcMsgs++
        const [id, data] = args as [string, string]
        setTimeout(() => { att.acknowledge(wc, id, data.length) }, 4)
      },
    })
    att.controlFlow({ pause: (id) => { pty.pauseOutput(id) }, resume: (id) => { pty.resumeOutput(id) } })
    const windowMs = Number(process.env.FLUSH_MS ?? 0)
    const co = new PtyDataCoalescer({ onFlush: (id, data) => { att.sendTo(id, IPC.ptyData, id as never, data) }, ...(windowMs > 0 ? { schedule: (cb: () => void) => { const t = setTimeout(cb, windowMs); return { cancel: () => { clearTimeout(t) } } } } : {}) })
    co.onFlushed((id, data) => { att.recordSent(id, data.length) })
    let rawBytes = 0, chunks = 0
    pty.onData((id, data) => { rawBytes += data.length; chunks++; co.push(id, data) })
    const ids = Array.from({ length: N }, (_, i) => `bench-${i}`)
    const tabs = new ActiveTabsService({ tabs: { list: () => ids.map((id, i) => ({ windowNumber: 1 + (i % 2), key: id, view: 'terminal', label: id, ptyId: id })) as never }, pty, chats: { state: () => null } as never, transcripts: { runningBackgroundTasks: async () => 0 }, now: Date.now })
    let activityMs = 0, activityCalls = 0
    const activity = setInterval(() => { const t = performance.now(); void tabs.list().then(() => { activityMs += performance.now() - t; activityCalls++ }) }, 500)
    const emitter = join(BENCH, 'emit.mjs')
    const r = await measure(async () => {
      for (const id of ids) { pty.spawn({ id, cwd: BENCH, command: `exec node ${emitter} ${RATE_KBPS} ${SECONDS}`, cols: 160, rows: 45, tui: true }); for (const wc of [1, 2]) att.attach(wc, id) }
      await sleep(2500)
      const during = { fds: fds(), children: Number(execFileSync('/bin/sh', ['-c', `pgrep -P ${process.pid} | wc -l`]).toString().trim()) }
      await sleep((SECONDS - 1) * 1000)
      return during
    })
    clearInterval(activity)
    const kill = await measure(() => pty.killAll())
    await sleep(500)
    const after = { fds: fds(), children: Number(execFileSync('/bin/sh', ['-c', `pgrep -P ${process.pid} | wc -l`]).toString().trim()) }
    co.dispose()
    return { ptys: N, targetKBps: RATE_KBPS, seconds: SECONDS, run: { ...r, value: undefined }, fdsBefore: fdBase, during: r.value, after, rawMBps: ms(mb(rawBytes) / (r.wallMs / 1000)), chunksPerSec: Math.round(chunks / (r.wallMs / 1000)), ipcMsgsPerSec: Math.round(ipcMsgs / (r.wallMs / 1000)), ipcMBps: ms(mb(ipcBytes) / (r.wallMs / 1000)), serializeMsTotal: ms(serializeMs), activityList: { calls: activityCalls, meanMs: ms(activityMs / Math.max(1, activityCalls)) }, killAll: { ...kill, value: undefined } }
  },

  /** What survives a kill: a tool command in its own process group (as Claude Code starts each Bash call) and one in claude's group. */
  async orphans() {
    const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
    const grandkids = (marker: string): number[] => { try { return execFileSync('/usr/bin/pgrep', ['-f', `sleep ${marker}`]).toString().trim().split('\n').filter(Boolean).map(Number) } catch { return [] } }
    const script = (a: string, b: string, trapHup: boolean): string => `node -e "${trapHup ? "process.on('SIGHUP',()=>{});" : ''}const cp=require('child_process');cp.spawn('sleep',['${a}'],{detached:true,stdio:'ignore'}).unref();cp.spawn('sleep',['${b}'],{stdio:'ignore'});setInterval(()=>{},1000)"`
    const out: Record<string, unknown> = {}
    const pty = new PtyManager()
    const cases: [string, string, string, boolean][] = [['ptyKillAndWait', '7301', '7302', false], ['ptyKillAndWaitIgnoresHup (escalates to SIGKILL -pgid)', '7303', '7304', true]]
    for (const [name, a, b, trap] of cases) {
      pty.spawn({ id: name, cwd: BENCH, command: `exec ${script(a, b, trap)}`, tui: false })
      await sleep(2500)
      const own = grandkids(a), same = grandkids(b)
      const result = await pty.killAndWait(name, 1500)
      await sleep(1000)
      out[name] = { killResult: result, ownGroupToolSurvived: own.some(alive), sameGroupToolSurvived: same.some(alive) }
      for (const p of [...own, ...same]) if (alive(p)) process.kill(p, 'SIGKILL')
    }
    // Chat/resident path: spawnLoginShell detached + stop() (SIGTERM to -pgid, then SIGKILL).
    const chat = spawnLoginShell({ command: { bin: 'node', flags: ['-e', `const cp=require('child_process');cp.spawn('sleep',['7305'],{detached:true,stdio:'ignore'}).unref();cp.spawn('sleep',['7306'],{stdio:'ignore'});setInterval(()=>{},1000)`], positional: [] } as never, cwd: BENCH, detached: true, stdin: 'ignore' })
    await sleep(2500)
    const own = grandkids('7305'), same = grandkids('7306')
    await chat.stop(1500); await sleep(1000)
    out['spawnLoginShell.stop (chat, resident)'] = { ownGroupToolSurvived: own.some(alive), sameGroupToolSurvived: same.some(alive) }
    for (const p of [...own, ...same]) if (alive(p)) process.kill(p, 'SIGKILL')
    return out
  },

  /** A window that stops acknowledging (a crashed renderer that was never destroyed): does its pty's child stall? */
  async stall() {
    const pty = new PtyManager()
    const windows = new Map<number, SendTarget>([[7, { isDestroyed: () => false, send: () => { /* crashed: never acks */ } }]])
    const att = new WindowAttachments((wc) => windows.get(wc) ?? null)
    const flow: string[] = []
    att.controlFlow({ pause: (id) => { flow.push('pause'); pty.pauseOutput(id) }, resume: (id) => { flow.push('resume'); pty.resumeOutput(id) } })
    const co = new PtyDataCoalescer({ onFlush: (id, data) => { att.sendTo(id, IPC.ptyData, id as never, data) } })
    co.onFlushed((id, data) => { att.recordSent(id, data.length) })
    let read = 0
    pty.onData((id, data) => { read += data.length; co.push(id, data) })
    const progress = join(BENCH, 'stall-progress')
    writeFileSync(progress, '0')
    pty.spawn({ id: 'agent', cwd: BENCH, command: `exec node ${join(BENCH, 'emit.mjs')} 2048 30 ${progress}`, tui: false })
    att.attach(7, 'agent')
    const sampleAt = async (t: number): Promise<{ t: number; mainReadKB: number; childWroteKB: number }> => { await sleep(t); return { t, mainReadKB: Math.round(read / 1024), childWroteKB: Math.round(Number(readFileSync(progress, 'utf8') || 0) / 1024) } }
    const s = [await sampleAt(2000), await sampleAt(3000), await sampleAt(3000)]
    att.detachWindow(7) // what a render-process-gone handler would do
    const afterDetach = await sampleAt(2000)
    await pty.killAndWait('agent', 1000)
    co.dispose()
    return { platformPausesReads: process.platform !== 'linux', flow, samplesWhileCrashedWindowAttached: s, afterDetachWindow: afterDetach }
  },

  /** chokidar as SessionWatcher configures it: descriptors per watched transcript, and the cost of 20 agents appending. */
  async watcher() {
    const m = manifest()
    const big = join(BENCH, 'watch3000')
    for (let d = 0; d < 150; d++) { const dir = join(big, `-proj-${d}`); mkdirSync(dir, { recursive: true }); for (let f = 0; f < 20; f++) writeFileSync(join(dir, `${d}-${f}.jsonl`), '{}\n') }
    const out: Record<string, unknown> = { fdsBaseline: fds() }
    for (const [label, dir, files] of [['600 sessions / 30 folders', m.projects, 600], ['3000 sessions / 150 folders', big, 3000]] as const) {
      let changes = 0
      const w = new SessionWatcher({ dir, onChange: (p) => { changes += p.length } })
      const start = await measure(async () => { w.start(); await sleep(6000) })
      const watchedFds = fds()
      const targets = dir === big ? readdirSync(join(big, '-proj-0')).slice(0, 20).map((f) => join(big, '-proj-0', f)) : all(m).slice(0, 20).map((e) => e.file)
      const churn = await measure(async () => { for (let t = 0; t < 50; t++) { for (const f of targets) appendFileSync(f, '{"type":"progress"}\n'); await sleep(200) } await sleep(1500) })
      w.dispose(); await sleep(1500)
      out[label] = { files, fdsWhileWatching: watchedFds, fdsAfterDispose: fds(), start: { ...start, value: undefined }, twentyFilesAppendedAt5Hz10s: { ...churn, value: undefined, changedPathsReported: changes } }
    }
    return out
  },

  /** ChatSession.read's line buffering (copied verbatim) on one long stream-json line, vs a scan that resumes where it stopped. */
  async chatLine() {
    const out: Record<string, unknown> = {}
    for (const sizeMb of [2, 8, 32]) {
      const line = `{"type":"user","message":{"content":[{"type":"text","text":"${'x'.repeat(sizeMb * 1048576)}"}]}}\n`
      const chunks: string[] = []; for (let i = 0; i < line.length; i += 65536) chunks.push(line.slice(i, i + 65536))
      const current = await measure(async () => {
        let buffer = ''; let n = 0
        for (const chunk of chunks) {
          buffer += chunk
          let newline: number
          while ((newline = buffer.indexOf('\n')) >= 0) { JSON.parse(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); n++ }
          await new Promise((r) => { setImmediate(r) })
        }
        return n
      })
      const resumed = await measure(async () => {
        const parts: string[] = []; let n = 0
        for (const chunk of chunks) {
          let from = 0, nl: number
          while ((nl = chunk.indexOf('\n', from)) >= 0) { parts.push(chunk.slice(from, nl)); JSON.parse(parts.join('')); parts.length = 0; from = nl + 1; n++ }
          if (from < chunk.length) parts.push(chunk.slice(from))
          await new Promise((r) => { setImmediate(r) })
        }
        return n
      })
      out[`${sizeMb}MB line`] = { current: { ...current, value: undefined }, resumeScan: { ...resumed, value: undefined } }
    }
    return out
  },
}

const name = process.argv[2] ?? ''
const fn = scenarios[name]
if (fn === undefined) { console.error(`unknown scenario ${name}; one of ${Object.keys(scenarios).join(', ')}`); process.exit(2) }
void fn().then((result) => { console.log(JSON.stringify({ scenario: name, node: process.version, result }, null, 1)); process.exit(0) })
```

</details>
