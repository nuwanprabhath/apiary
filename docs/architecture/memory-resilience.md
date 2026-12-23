# Memory resilience: one runaway agent must not take Apiary down

## What happened

On 2026-12-09 at 08:08, systemd-oomd killed Apiary on the maintainer's Ubuntu work machine. Memory
pressure across the login session had been over 80% for more than 20 seconds. Electron puts its
main process in `app-apiary-<pid>.scope`, and every child Apiary forked landed in that cgroup too:
Regent, the MR desk, every chat and terminal, and whatever each agent ran (subagents, test suites).
oomd kills a whole leaf cgroup, so the one cgroup holding everything went: 35.4 GB at its peak.
Slack messages sent afterwards got no eyes until Apiary was started again by hand.

## How systemd-oomd chooses

Only leaf cgroups (or cgroups with `memory.oom.group` set) under the monitored unit
(`user@<uid>.service`, limit 50% for 20 s on Ubuntu) are candidates. They are ranked by
ManagedOOMPreference, then by reclaim (pgscan) rate, then by memory use; the first is killed with
SIGKILL. ManagedOOMPreference=avoid is honoured only for cgroups owned by root, so a user app
cannot protect itself that way. GNOME Terminal's answer is the one used here: each tab runs in its
own `vte-spawn-<uuid>.scope`, so oomd picks the tab that is reclaiming.

## The design

Why a scope per child, and what was ruled out: [ADR-0025](../adr/0025-each-long-lived-child-runs-in-its-own-systemd-scope.md).

1. **Isolate** (`src/main/exec/processIsolation.ts`). Every long-lived child (terminal, chat,
   resident) starts as `systemd-run --user --scope --expand-environment=no --slice=app.slice
   --unit=apiary-<kind>-<ref>-<random> -- $SHELL -l -c …`. In scope mode systemd-run moves itself
   into the new scope and execs the command, so the pid is the command's (session tracking reads
   `~/.claude/sessions/<pid>.json`). Expansion is off because scope mode would rewrite `$0`, `$@`
   and any `$` in a prompt. `probe()` runs once at startup and turns isolation on only when a scoped
   `sh -c 'echo $$'` prints the pid it was spawned as, which rules out macOS, no user manager (an
   SSH session), systemd older than 254 and a forking systemd-run. Each child's `oom_score_adj` is
   raised to 500 (util-linux `choom`), so the kernel's own OOM killer also takes an agent
   before Apiary (Chromium's renderers are at 300).
2. **Classify.** A child that dies of a SIGKILL Apiary did not send is a kill from outside. With a
   scope, its `Result` says `oom-kill` for a memory kill (read once systemd has seen the scope
   empty, then the failed scope is reset). `spawnLoginShell`'s exit carries the `cause`, and
   `ProcessIsolation.onKilled` hears every one.
3. **Recover** (`src/main/residents/residentRecovery.ts`). A killed resident is started again after
   3 s, resumed on its session, with a note saying what was lost and what to do; more than 3 kills in
   30 minutes and it stays stopped with its badge saying why. A killed chat's error names the kill,
   which the driver's `stopped` event carries to Regent, who can resume it by sending to it.
4. **Tell Regent** (`src/main/desk/memoryDesk.ts`). Notes beginning `[Apiary memory]`: a chat outside
   any Slack task or a terminal killed, another resident restarted or not, memory pressure building,
   and Apiary itself having been killed last time (`src/main/app/previousRun.ts`: a stale
   `apiary.pid`, and on Linux the journal's `oom-kill` line for its scope). When Regent itself is
   killed too often, Apiary posts in every open task thread instead.
5. **Warn first** (`src/main/exec/memoryWatch.ts`). Every minute (every 10 s while pressure builds)
   the watch reads the user manager's `memory.pressure` "full avg10", the figure oomd acts on, and
   each child's memory (its scope's `memory.current`, else its process tree's RSS from `ps`). At 20%
   it tells Regent the heaviest processes, at most once per 10 minutes, so it can stop work before
   oomd does. It also reads main's own V8 heap: at 85% of `heap_size_limit` it warns Regent the
   same way and within the same cooldown, since past the limit main itself aborts. It logs a sample
   every 5 minutes, and every sample under pressure, under scope `memory`, with main's heap, its
   memory outside the heap (`mainExternalMb`), each worker thread's own heap (`threads`, from
   `src/main/exec/threads.ts`: the search and screen workers), main's private memory
   (`mainPrivateMb`, the footprint on macOS) and each window's renderer memory. A private figure far
   above the heap means memory main freed is still held: macOS keeps the compressed pages of a large
   heap V8 has released. To see what a heap holds, Settings → Diagnostics saves a heap snapshot of
   main and each thread (`src/main/exec/heapSnapshots.ts`).

   Each window also logs itself (`src/renderer/state/windowMemoryLog.ts`, scope `renderer:memory`):
   every 5 minutes, and at once when it grew or shrank by 64 MB. A line has the process's private
   memory, the V8 heap and the page's heap each as used and as held, the number of elements, and what
   is keeping it: transcript messages and their characters, chats, the session tree, terminals and
   their cells. How to read one:

   - `heapUsedMb` rose with a count below it: that holder is the cause.
   - `heapUsedMb` rose and no count did: something unlisted holds it; take a heap snapshot.
   - `heapHeldMb` is far above `heapUsedMb`: the memory was freed and V8 has not given it back yet.
   - `privateMb` rose and neither heap did: images, the GPU or worker threads.

   A new store or cache that can grow registers itself with `holdsMemory`
   (`src/renderer/state/heldMemory.ts`), reporting counts and sizes, never content.

6. **End the whole tree** (`src/main/exec/processTree.ts`, `ProcessIsolation.beforeKill`). Claude
   Code starts each tool command in a session of its own, so a signal to the agent or its process
   group never reaches it, and a SIGKILLed agent cannot pass one on: a test suite or dev server ran
   on with no owner, and on Linux kept its scope alive for days. Only what sits below a `claude` is
   an agent's, and `reapRule` (`processIsolation.ts`) decides which that is. A chat, a resident,
   and a terminal whose command starts claude (`SpawnOptions.tui`) run claude at their root, so
   their whole tree goes. A plain shell terminal is the user's: a job they left running in it
   (`nohup cmd &`, `setsid`, `disown`, a dev server) survives closing the tab or quitting, as in any
   terminal app. There only the subtrees of the claude processes Claude Code records in
   `~/.claude/sessions/<pid>.json` that are below the shell at snapshot time are ended; with none
   recorded no `ps` is taken. Claude is never found by its process name: a native install is named
   after its version and an npm install runs as `node`. Before Apiary signals the child it records
   what is to be ended; once the child has exited (or on the SIGKILL escalation) it ends that. For a
   chat or resident with a scope (Linux) that is one `systemctl --user kill --signal=SIGKILL
   <unit>.scope`, which takes everything in the cgroup; a terminal's scope is never killed whole,
   since it holds the user's jobs too. Otherwise one `ps -A -o pid=,ppid=,pgid=` before the kill
   gives the processes and their groups; each recorded group still there gets SIGTERM, then SIGKILL
   after 2 s. A group a process outside the agent's subtree is in (the shell's) is never signalled
   whole; its agent members are signalled alone. Apiary's own group,
   and pid 1's, are never signalled; a descendant in Apiary's group is signalled alone. A program
   started with `launchDetached` (VS Code) is Apiary's child, not the agent's, so it is never in a
   snapshot. `killAll` on quit waits for this within its own timeout. At start on Linux, each
   `apiary-*` scope an earlier run left is logged with its kind, age, process count and memory, and
   left alone: what it holds is the user's.

Regent's prompt tells it to run heavy work in sessions of their own rather than its own subagents,
so that a kill takes that session and not Regent.

## Limits

- Apiary's own scope can still be chosen when it is the one reclaiming (its renderers, a huge
  transcript). Nothing restarts Apiary itself; the next start tells Regent.
- On macOS there is no oomd; a jetsam kill is a SIGKILL from outside and is reported as `outside`.
- Short `claude -p` calls (digests, pets) stay in Apiary's scope: they are brief, and a scope each
  would cost a D-Bus round trip per call.
