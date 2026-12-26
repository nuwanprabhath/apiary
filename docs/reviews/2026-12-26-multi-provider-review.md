# Multi-provider review and implementation plan

Reviewed at `022d418f` (v2.0.0) on 2026-12-26. No application code was changed by the review.
Its plan was carried out in 2.1.0; where this text and the code differ, the code wins.

**How this was made.** Five agents each reviewed one area: core, UI and settings, testing, outside research, and codebase
health. The lead then re-read the code behind the main findings, settled disagreements, and wrote the plan. Their full
reports, with more evidence than fits here, are in `.agent-reports/mp-review/` (git-ignored, on this machine only).

## How sure each finding is

| Mark | Meaning |
| --- | --- |
| **R** | Reproduced: Apiary's own code was run outside the app and showed it |
| **T** | Traced: followed in the code from trigger to effect, not run |
| **P** | Plausible: one fact is still unproven, and the text says which |

Nobody launched the app or ran the real `claude` or `agy`. Nothing was run on Linux.

## Contents

1. [Executive summary and scorecard](#1-executive-summary-and-scorecard)
2. [External lessons and pitfalls](#2-external-lessons-and-pitfalls)
3. [Audit findings](#3-audit-findings)
4. [Target architecture](#4-target-architecture)
5. [Parallel implementation plan](#5-parallel-implementation-plan)
6. [Decisions made by the owner](#6-decisions-made-by-the-owner)
7. [What was not covered](#7-what-was-not-covered)

---

## 1. Executive summary and scorecard

**Evolve the present design; do not replace it.** One registry, one adapter per provider with nullable parts, capabilities as
data, a closed `ProviderId`, and Apiary's own journal are the right base. T3 Code and Paseo, the two closest active
products, ended up with much the same shape.

**Fix the bugs first.** Eleven high-severity findings need attention before new structure: eight are product bugs in
v2.0.0, and three are test gaps that would hide such bugs. Three of the bugs (H1 to H3) have nothing to do with providers.

### High-severity findings

| ID | Finding | Who it affects | Mark |
| --- | --- | --- | --- |
| H1 | A scheduled message can press Enter on an open permission box and approve it | Anyone scheduling to a terminal session | R in a stand-in terminal; P for the real `claude` |
| H2 | Git actions are killed after 15 s; a worktree that was created is reported as failed | Slow hooks, large repos, slow links | R |
| H3 | Scheduled messages are wiped if anything schedules before the file is loaded | Narrow: auto continue at startup, or a remote window during a locked keyring | R |
| C1 | A running Antigravity session can be removed; it disappears and keeps working | Antigravity users | T, detector R |
| C2 | A failed or out-of-quota Antigravity turn shows as finished, and a handover note counts as delivered | Antigravity users at a limit | R in Apiary; P on `agy` 1.6.4 |
| U1 | In a remote window, the chosen agent is dropped and the default starts | Remote users; text can reach the wrong vendor | T |
| U2 | "Continue in agent" starts a chat that default settings cannot show, including its permission requests | Anyone switching provider with chat mode off (the default) | T |
| U3 | Claude always reads as "Ready", even when it is not installed | Antigravity-only users | T |
| Q1 | No release gate for a changed `agy`; its checked version is written and never read | Every Antigravity release | T |
| Q2 | The fake `agy` runs the command after a "deny", so the main permission tests cannot catch a wrong answer | Test reliability | R |
| Q3 | Two providers are missing from the bridge contract, and remote windows are untested with a second provider | Test reliability | T |

### Scorecard

| Area | Now | Main reason |
| --- | --- | --- |
| Provider abstraction | Good | Right shape; the contract is typed by Claude's modules, and the ACP layer only runs `agy` |
| Session identity and stored state | Fair | An unknown provider reads as Codex; older builds drop newer provider settings |
| IPC and remote | Good | Exact version match between machines; provider calls carry ids only |
| Security invariants | Good | All hold for both providers; environment stripping differs between chat and terminal |
| Daily workflow in the UI | Good | Mostly neutral; two real bugs and about a dozen wrong names |
| Readiness and first run | Weak | Readiness is a guess after every start |
| Settings architecture | Fair | Strong schema and search; one agent's settings are spread over four sections |
| Provider tests | Fair | Excellent integration base; the fake is too forgiving and `agy` has no gate |
| General health | Good | All static checks pass with empty baselines; the defects are in timing and missing checks |

### Where this is going

- Each provider is **one descriptor** (data both sides read) plus **one module** (behaviour in main).
- Generic code asks the registry what a provider can do **now**, never its name or a static table.
- Any ACP agent is a small **dialect** on a shared engine. Codex uses its own protocol.
- Every provider passes **one conformance suite**, kept honest by a test-only third provider.
- After that, adding a provider means its own folder, its descriptor, one registration line, one consent entry and its test kit.

---

## 2. External lessons and pitfalls

Facts were checked on 2026-12-26. The research report has a link for every claim, including the smaller ones left out here.

### Lessons mapped to Apiary

| What goes wrong elsewhere | Evidence | What Apiary should do |
| --- | --- | --- |
| **A failed turn looks finished** | `agy` sends the error as text, then ends normally ([#1570](https://github.com/google-antigravity/antigravity-cli/issues/1570), [#1485](https://github.com/google-antigravity/antigravity-cli/issues/1485), still open). Paseo saw the same with Claude ([#7636](https://github.com/getpaseo/paseo/issues/7636)) | Fix C2. Give the end of a turn a failure class and a reset time |
| **Several processes share one provider store** | Older `agy` versions corrupted each other's conversations ([Paseo #10776](https://github.com/getpaseo/paseo/issues/10776)), and parallel sign-in refreshes deleted the shared login ([agy #1959](https://github.com/google-antigravity/antigravity-cli/issues/1959), still open) | Set a minimum version per provider (C3). Keep one process per chat |
| **Accounts bleed into each other** | An inherited `CLAUDE_CONFIG_DIR` billed the wrong subscription for two days ([Paseo #8709](https://github.com/getpaseo/paseo/issues/8709)) | Warn when the inherited folder is one of Apiary's own accounts (C14) |
| **Terminal scraping breaks** | [coder/agentapi](https://github.com/coder/agentapi), built on it, is archived. A hidden terminal accepted trust prompts ([Orca #13086](https://github.com/stablyai/orca/issues/13086)) | Keep reading the screen for activity only. H1 is Apiary's own version of this |
| **Pinned CLIs stop working** | OpenAI revoked the certificate that signed Vibe Kanban's pinned Codex ([#3499](https://github.com/BloopAI/vibe-kanban/issues/3499)) | Keep running the person's own program, with a minimum version and a live check |
| **Own copy drifts from the provider's history** | T3 Code imports went stale ([#28677](https://github.com/pingdotgg/t3code/issues/28677)) | Already guarded: always load, then reconcile. Keep it |
| **Interfaces grow sideways** | T3's session interface has about 40 optional members | Group optional parts, and never stub them (C8) |
| **Lowest common denominator** | T3's rule: never emulate a missing permission mode | Capabilities may only narrow. Keep the four permission modes closed |

### Should Apiary adopt ACP?

**Yes as an adapter type. No as the internal model. No for Claude Code.**

- **As an adapter type:** Apiary already speaks it, it is `agy`'s only structured channel, and OpenCode and others offer it.
- **Not internally:** the [v2 preview](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/v2/migration.mdx)
  removes `session/load`, `session/set_mode` and `tool_call`, and changes how a turn ends. Quota is still only a proposal.
- **Not for Claude Code:** Claude over ACP runs on the Agent SDK. Anthropic's
  [legal page](https://code.claude.com/docs/en/legal-and-compliance.md) tells developers building products to use API keys,
  while allowing a person to sign in to the unmodified `claude` program. Send-now, `/btw`, the MCP card and resident hooks
  would also need vendor extensions or be lost.

### Which provider next

| Provider | Recommendation | Why |
| --- | --- | --- |
| **Codex CLI** | First | `codex app-server` covers threads, approvals, history and limits. It is not ACP. OpenAI's own pages disagree on whether it is stable, so plan for breakage |
| **OpenCode 2** | Second | The most complete ACP support found, so it proves the shared engine |
| **Cursor CLI** | Wait | Its docs now redirect to Grok Build, and the CLI is mid-merge |
| **Gemini CLI** | Skip | Its [README](https://github.com/google-gemini/gemini-cli) says free, Pro and Ultra users moved to Antigravity CLI on 2026-06-18 |

**The assumption Codex and OpenCode will break:** both now run a shared background server, so "the process I started owns the
conversation" stops being true. That affects open-elsewhere detection, stopping work, and per-process memory limits.
Start them privately at first (`codex --no-daemon`, `opencode --standalone`) and check both flags before relying on them.

---

## 3. Audit findings

Severity: **H** high, **M** medium, **L** low. The last column is the workstream in section 5 that fixes it.
The lead raised C1 from medium to high, because the agent carries on unseen, possibly in auto mode.

### 3.1 Backend and provider interface

| ID | Sev | Finding and evidence | Mark | Stream |
| --- | --- | --- | --- | --- |
| C1 | H | **A running Antigravity session can be removed.** `removeSession` asks only `catalog.isLive` (`src/main/sessions/sessionActions.ts:75-79`), which matches only programs named `claude` (`src/main/claude/live/liveSessionDetector.ts:29`). The journal is then erased (`src/main/sessions/sessionActions.ts:80-84`) while `agy` keeps working. The right question already exists at `src/main/app/privacyTargetsContainer.ts:55-58` | T, detector R | 0.4 |
| C2 | H | **A failed Antigravity turn shows as finished.** `end_turn` always becomes `done` (`src/main/providers/antigravity/acpEvents.ts:223-231`), and a quota is recognised only when the prompt is rejected (`src/main/providers/antigravity/acpEngine.ts:282-291`). `agy` streams a `⚠` line and ends normally. A handover note counts as taken on the first streamed text (`src/main/sessions/noteDelivery.ts:53`), and the limit test there knows only Claude's sentence (`src/main/sessions/noteDelivery.ts:21`). One recorded failure on 1.6.4 would settle the rest | R / P | 0.6 |
| C3 | M | **No minimum `agy` version.** Any version is `ready` (`src/main/providers/antigravity/probe.ts:14-19`), although versions before 1.5.28 could mix up conversations when two ran. Suggested minimum: 1.6.1 | T | 0.6 |
| C4 | M | **Changed `agy` output shows as an empty, finished turn.** Unknown updates are logged once and dropped (`src/main/providers/antigravity/acpEvents.ts:177-186`), and an unknown stop reason means `done` | T | 0.6 |
| C5 | M | **An unknown provider has three identities.** The row reads as `codex` (`src/main/store/sessionStore.ts:28`, `src/main/store/sessionStore.ts:74`), `providerOf` gives null, and many callers then assume Claude (`src/main/providers/registry.ts:57`). Tabs fall back to `codex` too (`src/main/app/residentsContainer.ts:156`). Once Codex ships, unknown sessions could be started as Codex | R | 1.1 |
| C6 | M | **An older build deletes a newer provider's settings, with no backup.** Only three ids are returned (`src/shared/settings/providers.ts:43`) and written straight back at launch (`src/main/settings/settingsService.ts:33-37`). v2.0.0 will always do this, so the fix must ship well before a fourth provider id | R | 0.3 |
| C7 | M | **Erase and retention count journals they skipped.** A file is counted as trimmed (`src/main/privacy/retentionSweeper.ts:47-48`) even when its provider is unknown (`src/main/app/privacyTargetsContainer.ts:60`) or has no journal (`src/main/providers/conversationSync.ts:285-286`). A person who erases data is told it is gone when it is not | R | 0.4 |
| C8 | M | **The adapter contract is typed by Claude's modules** (`src/main/providers/types.ts:9-12`). `ChatEngine` requires `sendNow`, `stopTask` and `mcp` of everyone, so `agy` stubs them (`src/main/providers/antigravity/acpEngine.ts:384-387`), and `chatService` reports success for calls that did nothing (`src/main/chat/chatService.ts:297`, `src/main/chat/chatService.ts:309`) | T | 1.1 |
| C9 | M | **One capability stands for another.** `residents` also means "can enforce restrictions" (`src/main/providers/capabilityRefusals.ts:10`). `terminal.rename` also decides whether Apiary can read typed input (`src/renderer/features/pane/SessionBody.tsx:70`) | T | 1.1 |
| C10 | M | **Two sources of truth for capabilities.** The registry narrows them for the renderer (`src/main/providers/registry.ts:93`), but main and several components read the static table, for example `src/main/schedule/scheduleService.ts:104` and `src/renderer/features/pane/TabContextMenu.tsx:46`. `import` and `changeSurface` are narrowed and then read by nobody (`src/main/providers/antigravity/conversations.ts:55`). No bug today; a trap for the next CLI | T | 1.1, 2.6 |
| C11 | M | **The ACP layer only runs `agy`.** The program and its texts are fixed (`src/main/providers/acp/acpProcess.ts:24`, `src/main/providers/acp/acpProcess.ts:46`), and the mostly generic engine is in `src/main/providers/antigravity/`. A second ACP agent would copy about 400 lines. **Highest-leverage refactor** | T | 2.1 |
| C12 | M | **Permission choices are collapsed by kind** (`src/main/providers/antigravity/acpEvents.ts:239-241`). With two "allow once" options, only the last can be reached, and it may be the wider one. Harmless for `agy` today | R | 2.1 |
| C13 | M | **"Is it running?" is a Claude mechanism with a second copy for `agy`** (`src/main/providers/antigravity/launch.ts:27-45`). This is the root cause of C1 | T | 2.3 |
| C14 | L | **Environment isolation differs.** A chat strips Claude's variables after the login shell (`src/main/providers/acp/acpProcess.ts:28-35`); a terminal does it before (`src/main/pty/ptyManager.ts:200`), so a key exported in a shell profile reaches an `agy` terminal. Separately, an inherited `CLAUDE_CONFIG_DIR` becomes the main account (`src/main/app/config.ts:12-13`) | R / P | 2.2 |
| C15 | M | **Model ids and efforts are closed.** `/`, `:` and `_` are rejected (`src/shared/domain/chat.ts:64`), and efforts are five fixed words (`src/shared/domain/chat.ts:70`). This blocks ids such as `vendor/model` | R | 3.1 |
| C16 | M | **Generic code assumes UUID session ids** (`src/shared/domain/ids.ts:14`, `src/renderer/state/sessionBusy.ts:20-22`). The same id under two providers silently hides the second conversation (`src/main/providers/conversationSync.ts:94`) | T | 3.2 |
| C17 | L | **Wiring by name** where the registry could loop: journals (`src/main/app/providersContainer.ts:150`), consent (`src/main/providers/helperAccess.ts:17-18`), meters (`src/main/statusBar/builtin.ts:12`) | T | 2.2 |

**Sound; do not change:** the IPC contract and exact-version handshake (`src/main/remote/remoteServer.ts:347-355`), session
paths resolved only in main, refusing a restricted session on a provider that cannot enforce limits, never widening a
permission, dropping `agy`'s error output instead of logging it, and one live surface per conversation.

### 3.2 Frontend, UX and settings

| ID | Sev | Finding and evidence | Mark | Stream |
| --- | --- | --- | --- | --- |
| U1 | H | **The chosen agent is dropped in a remote window.** `requestFolder()` is called without the choice (`src/renderer/app/useSessionStarters.ts:85`), and `startSessionInBrowsedFolder(id)` starts the default (`src/renderer/features/folderBrowser/useFolderBrowserRequest.tsx:38`) | T | 0.5 |
| U2 | H | **"Continue in agent" opens a chat that cannot be shown.** Main always starts a chat (`src/main/sessions/providerSwitch.ts:150`), chat mode is off by default (`src/shared/settings/schema.ts:147`), and permission cards are drawn only in `ChatTimeline` (`src/renderer/features/chat/ChatTimeline.tsx:311-316`, chosen at `src/renderer/features/transcript/Transcript.tsx:120`). The provider test setups turn chat mode on. **Fix:** in `src/renderer/features/pane/SessionBody.tsx:59`, use chat mode whenever the session has a live chat | T | 0.5 |
| U3 | H | **Claude is always "Ready"** (`src/main/providers/claude/claudeAdapter.ts:34`). Without it, chats, themes, pets, residents and Slack are offered and fail with raw shell text | T | 2.5 |
| U4 | M | **Readiness is a guess after each start.** Unseen means `ready` (`src/main/providers/registry.ts:92`), and only Settings probes (`src/main/ipc/handlers/providers.ts:13`). The worktree dialog can make a worktree for an agent that cannot start (`src/renderer/features/git/NewWorktreeDialog.tsx:57`) | T | 2.5 |
| U5 | M | **A relative Claude path is discarded without a word.** Validation rejects it (`src/shared/settings/schema.ts:78-79`) and the dialog closes as if saved (`src/renderer/features/settings/SettingsDialog.tsx:109-114`). A trailing space is accepted | R | 2.4 |
| U6 | M | **The Claude usage question opens by itself** for someone without Claude (`src/main/statusBar/claudeUsage/plugin.ts:348-349`, `src/renderer/features/statusBar/StatusBar.tsx:128`) | T | 2.2 |
| U7 | M | **The 30-day clean-up removes Antigravity chat text, and Settings does not say so** (`src/renderer/features/settings/sections/PrivacySection.tsx:157`). Text `agy` has also lost is gone for good. Designed that way; see decision 1 | T | 2.4 |
| U8 | M | **The Privacy page never mentions Google** (`src/renderer/features/settings/sections/PrivacySection.tsx:151`) | T | 2.4 |
| U9 | M | **Sessions of a switched-off provider lose their badge** (`src/renderer/state/providersStore.ts:40`), and resuming fails with no way to Settings | T | 2.6 |
| U10 | L | **Ctrl+Z in a new Antigravity terminal asks "Suspend Claude Code?"** (`src/renderer/features/pane/SessionBody.tsx:140`) | T | 0.5 |
| U11 | M | **File > New Session in Folder** always uses the default agent, and a failure reaches only the console (`src/main/index.ts:219-232`). The remote picker is always titled "Start a Claude session in…" (`src/main/index.ts:239`) | T | 0.7 |
| U12 | L | **About a dozen texts name the wrong agent**, such as "Import Claude Sessions" (`src/main/app/menu.ts:57`) and "Could not stop Claude" (`src/renderer/state/chatStore.ts:108`). The full table is in the UI report, section 1.2 | T | 2.6 |
| U13 | M | **Provider facts sit in about fifteen tables**, and "models Claude knows" is written four times. Type-safe, but every new provider edits files that other work also edits | T | 1.1, 2.6 |

**Settings layout.** The schema, validation and search are strong. The structure is not:

- Setting up Claude takes four sections: path in General, accounts in Accounts, meter in Plugins, model in Providers.
- One page mixes settings that save at once with one that waits for Save.
- The Providers page grows by a block per provider and lists Codex, which nobody can use.
- There is nowhere to set a default permission mode for a non-Claude agent.

#### Claude-only features when other agents are in use

| Feature | With Antigravity sessions | Without Claude installed |
| --- | --- | --- |
| Regent, Scout, digests | Sound: consent is asked at each read | Switch on, then fail with raw text (U3) |
| MR Desk | Neutral | Same as Regent |
| Slack | Same as Regent | Connects, but Regent cannot answer |
| Usage meters | Both shown; nothing marks which belongs to the focused session | Asks for consent by itself (U6) |
| Auto continue | Correctly unavailable | Setting still shown |
| Pets and themes | Neutral; remarks use Claude sessions only, on purpose | Designing new ones fails |
| Playbooks | Not followed by `agy`, and the page does not say so | Not applicable |

### 3.3 Testing and compatibility

| ID | Sev | Finding and evidence | Mark | Stream |
| --- | --- | --- | --- | --- |
| Q1 | H | **No release gate for `agy`.** The release script asks only about Claude (`scripts/release.mjs:141`). `tests/agy-compat/verified.json` is written (`tests/agy-compat/agyCompat.test.ts:43`) and read by nothing | T | 0.8 |
| Q2 | H | **The fake `agy` accepts anything.** It matches by method name (`tests/fixtures/fake-agy.mjs:67-74`) and completes the command after a "deny". The smoke e2e (`tests/e2e/providers.spec.ts:93-99`) would pass if Allow sent "deny" | R | 0.8 |
| Q3 | H | **The contract only knows Claude alone** (`tests/contract/clauses/providers.ts:12-16`), so component tests build the two-provider state by hand. The remote contract has the same gap | T | 1.3 |
| Q4 | M | **A partial live run marks a version as checked** (`tests/agy-compat/agyCompat.test.ts:39-44`). Fix before Q1 makes that file a gate | R | 0.8 |
| Q5 | M | **The capability guard is fooled by the provider's own code.** `tests/unit/architecture/capabilitiesAreRead.test.ts` counts a read inside the provider's folder, so the two unread flags in C10 pass | R | 1.1 |
| Q6 | M | **Live checks are thin.** `agy` has five tests. Claude's own permission prompt is never checked live | T | 3.3 |
| Q7 | M | **`agy` recordings cannot be remade.** There is no capture script, and they used a different handshake from Apiary's | T | 3.3 |
| Q8 | L | **The guard against real programs in e2e** knows only `agy` and `codex` (`tests/e2e/providerPrograms.ts:27`) | T | 0.8 |

**What is covered today.** C = covered, P = partly, - = nothing found, n/a = does not apply.

| Behaviour | Claude | Antigravity | Gap |
| --- | --- | --- | --- |
| Discovery and import | C | C | Component lists are hand-made |
| Chat, streaming, resume | C | C | No relaunch with an open `agy` tab |
| Permission: allow and deny | C | P | Q2 |
| Permission modes | C | P | The fake accepts any mode |
| Stop, crash, no process left | C | C | A cancelled turn was never recorded |
| Terminal status from the screen | C | P | One recorded version, never live |
| Handover both ways | C | C | End to end only from Claude to `agy` |
| Handover at a usage limit | P | - | No test proves that no process starts |
| Accounts kept apart | C | n/a | Not live |
| Remote window | C | - | Q3 |
| Two chats streaming at once | - | - | Text or a card could reach the wrong chat |
| Switched off or removed with a chat open | n/a | - | Behaviour is not written down |
| Real CLI | P | P | Q1, Q6 |

### 3.4 Unrelated bugs and tech debt

| ID | Sev | Finding and evidence | Mark | Stream |
| --- | --- | --- | --- | --- |
| H1 | H | **Enter on an open permission box.** `sendPrompt` pastes, then sends Enter without looking at the screen (`src/main/terminals/terminalService.ts:434-445`). Callers: schedules (`src/main/app/scheduleContainer.ts:204`), the chat box over a busy terminal (`src/renderer/features/transcript/useComposerSend.ts:116`) and the resume note (`src/main/app/continuityContainer.ts:76`). Only Regent's path checks (`src/main/driving/sessionDriver.ts:159-160`) | R / P | 0.1 |
| H2 | H | **Git killed after 15 s** (`src/main/git/branchOps.ts:89`): push, pull, merge and `worktree add`. The error never says it timed out (`src/main/exec/run.ts:58-65`), and retrying the same worktree name is refused (`src/main/git/gitService.ts:332-340`) | R | 0.2 |
| H3 | H | **Scheduled messages wiped.** The service starts empty (`src/main/schedule/scheduleService.ts:54`) and loads only in `start()` (`src/main/schedule/scheduleService.ts:66-71`), so an earlier save overwrites the file | R | 0.1 |
| H4 | M | **Quit hangs on Slack.** Requests have no time limit (`src/main/slack/slackApi.ts:131`), stopping waits for them (`src/main/slack/slackBridge.ts:104`), and terminals and the database close only afterwards (`src/main/index.ts:442-443`) | R | 0.7 |
| H5 | M | **Account switch misses a "+" terminal.** It checks only `pty.has(sessionId)` (`src/main/chat/chatService.ts:331`), so the terminal stays on the old account with no error | T | 0.4 |
| H6 | M | **A partial write replaces a good file.** `writeSync`'s count is ignored (`src/main/fs/atomicWrite.ts:21-22`). Every JSON store uses this. Everyday trigger plausible on Linux only | R / P | 0.3 |
| H7 | M | **An unreadable account file loses its login.** A file that does not parse is treated as empty (`src/main/accounts/claudeJsonSync.ts:5-13`) and written back (`src/main/accounts/claudeJsonSync.ts:51`), also widening its mode from 600 to 644 | R | 0.3 |

Low severity:

| ID | Finding and evidence | Mark | Stream |
| --- | --- | --- | --- |
| L1 | A due message is removed before it is sent, so a crash loses it (`src/main/schedule/scheduleService.ts:255-259`) | T | 0.1 |
| L2 | Taking a session into chat ends its terminal before checking that the folder exists (`src/main/chat/chatService.ts:187-196`) | T | 0.4 |
| L3 | The session watcher has no error listener (`src/main/sessions/sessionWatcher.ts:74-79`) | R | 0.2 |
| L4 | Changing an update setting during a check leaves two timers (`src/main/update/updateService.ts:165-171`, `src/main/update/updateService.ts:217-224`) | T | 0.2 |
| L5 | A disk error writing the schedule script stops Apiary from starting (`src/main/app/backgroundWork.ts:93`) | T | 0.7 |
| L6 | Quitting during the first scan lets startup carry on (`src/main/index.ts:341-370`) | P | 0.7 |
| L7 | Nothing requires a new `src/main` folder to have a row in `MAIN_EDGES` (`.dependency-cruiser.cjs:18`), so one without a row could import anything | T | 0.8 |

Typecheck, ESLint, dependency rules, dead code and CSS lint all pass, and every baseline is empty.

---

## 4. Target architecture

### 4.1 Principles

1. **Keep `ProviderId` closed.** A missing table row stays a compile error. No plugin system.
2. **A part is absent, never stubbed.** Callers refuse in words a person can act on.
3. **Ask the registry, not the table.** What a program reports may only narrow what it declares.
4. **Apiary's events and journal are the internal model.** No protocol type crosses the adapter.
5. **Permission modes stay closed.** They are a promise to the person; adapters map onto them.
6. **Limits are never dropped.** A provider that cannot hold a session to its restrictions refuses to start it.

### 4.2 Descriptor: data both sides read

One file per provider in a new `src/shared/providers/` folder. No Node and no React. It replaces `PROVIDER_TEXT`,
`PROVIDER_CAPABILITIES`, `HELPERS_READ_CONSENT` and most of the renderer's per-provider tables.

```ts
export interface ProviderDescriptor {
  id: ProviderId
  text: {
    label: string             // 'Claude'
    product: string           // 'Claude Code'
    command: string           // 'claude'
    recipient: string         // 'Anthropic'
    about: string
    historyKept: string       // 'in ~/.claude/projects'
    conversationGone: string
  }
  badge: { letters: string; outline: BadgeOutline }   // letters stay two characters: stored titles contain them
  searchWords: readonly string[]
  alwaysOn: boolean
  minimumVersion: string | null
  modelId: RegExp
  /** Models known before the program answers; [] when only it can say. */
  knownModels: readonly ChatModelInfo[]
  /** Consent Claude's helpers need to read its sessions. 'free' is Claude; null: never. */
  helpersRead: 'free' | PrivacyFeature | null
  /** Apiary keeps its own copy of the conversations. */
  ownCopies: boolean
  /** The most it can do. Only the registry reads this. */
  capabilities: ProviderCapabilities
  settings: readonly ProviderField[]
}
```

### 4.3 Capabilities

Grouped data instead of a flat list of `supportsX` flags: a flag cannot say *which* modes, or *when* a schedule works.

```ts
export interface ProviderCapabilities {
  terminal: {
    fork: boolean
    playbooks: boolean
    suspendGuard: boolean
    renameCommand: boolean                      // these three were one flag, `rename`
    readsTypedInput: boolean
    modelCommand: readonly string[] | null
  } | null
  chat: (ChatCapabilities & { stopTask: boolean }) | null
  sessions: SessionCapabilities
  accounts: AccountCapabilities
  policy: 'enforced' | 'none'                   // split from `residents`
  residents: boolean
}
```

How the flags named in the brief map onto this:

| Flag asked for | Where the answer is |
| --- | --- |
| `supportsTranscriptSync` | The adapter's `history` part: its own files, or a journal |
| `supportsUsageMeter` | `accounts.usageMeter`, with the `usage` part |
| `supportsSessionHandoff` | Always yes: Apiary's own draft needs no model. The `handover` part only adds a better note |
| `supportsHeadlessChat` | `chat !== null` |

### 4.4 `AgentProvider`: behaviour in main

An evolution of `ProviderAdapter` (`src/main/providers/types.ts:124-144`). It imports nothing from `accounts/`, `claude/` or `pty/`.

```ts
export interface AgentProvider {
  readonly descriptor: ProviderDescriptor
  /** Starts no session and spends nothing. */
  probe(): Promise<Pick<ProviderInfo, 'readiness' | 'version'>>
  readonly history: ProviderHistory | null
  readonly terminal: ProviderTerminal | null
  readonly chat: ProviderChat | null
  readonly processes: ProviderProcesses | null
  readonly accounts: ProviderAccounts | null
  readonly usage: (() => Promise<ProviderUsage>) | null
  readonly oneShot: (() => OneShot) | null
  readonly handover: HandoverWriter | null
  readonly close: (() => Promise<void>) | null
}

/** Exactly one record of a conversation. */
export type ProviderHistory =
  | { kind: 'files'; source: SessionSource }
  | { kind: 'journal'; list(): Promise<ListedConversation[]>; load(id: SessionId, cwd: string): Promise<TranscriptMessage[]> }

export interface ProviderProcesses {
  /** Finds its programs in one shared process table. `own`: Apiary started it. */
  scan(table: ProcessTable): Promise<{ sessionId: SessionId; pid: number; own: boolean }[]>
}

/** What must not happen, not how a CLI spells it. */
export interface LaunchPolicy {
  forbid: { write: boolean; shell: readonly string[]; tools: readonly string[] }
  env: Record<string, string>
}

/** `ChatEngine` keeps today's members, except that these three become optional. */
export interface OptionalChatParts {
  readonly sendNow?: (queuedId: string) => void
  readonly stopTask?: (taskId: string) => Promise<void>
  readonly mcp?: (request: McpRequest) => Promise<McpAnswer>
}

export interface ProviderModule {
  descriptor: ProviderDescriptor
  /** Applied after the login shell, for chat and terminal alike. */
  env: { strip: readonly RegExp[]; keep: readonly string[] }
  create(context: ProviderContext): AgentProvider
}

/** Built once per provider by the container, so no provider name appears there. */
export interface ProviderContext {
  settings(): ProviderPrefs
  isOn(): boolean
  journal: SessionJournal
  engine: EngineStates
  isolation: ProcessIsolation | null
  report(seen: ProviderReport): void
  now(): number
}
```

| Missing part | What callers do |
| --- | --- |
| `history` | List and import nothing |
| `terminal` or `chat` | Refuse by name; the UI offers the other |
| `processes` | Say it cannot tell whether the conversation is open elsewhere. Apiary's own chats and terminals still count |
| `accounts` | No account menu and no account environment |
| `usage` | No meter |
| `oneShot` | Utility work stays on Claude |
| `handover` | Apiary's own draft |
| `sendNow`, `stopTask`, `mcp` | Refuse in words; hidden on screen |
| `policy: 'none'` | A restricted session is refused |

**The end of a turn** also carries `resetsAtMs: number | null`. Do not add events for subagents or streamed command output until a
provider sends them.

**Shared ACP engine.** `createAcpProvider(dialect)` in `src/main/providers/acp/`. A dialect holds the program and arguments, mode map, tool
translation, failed-turn reader, texts and timeouts. The engine contains no agent name and exposes no ACP type, so ACP v2 can be added as a second translator.

**Session identity.** Keep `session_id` a UUID that Apiary owns: it is also a file name, tab key and terminal id. For a provider with other
ids, add a table `session_native(provider, native_id, session_id)` with `(provider, native_id)` as its key.

### 4.5 Settings

**Three groups:** shared settings, one "All agents" page, and one page per provider drawn from its descriptor.

```text
+------------------------------------------------------------------------------+
| Settings                              [ This computer | work-laptop ]     x  |
| [ Search settings          ]                                                 |
|  WORK                 |  Antigravity  (AG)            [ Use Antigravity ON ] |
|   Sessions            |  What you type to it goes to Google.                 |
|   Playbooks           |                                                      |
|   Search              |  PROGRAM                                             |
|   Terminal            |   State          Ready, 1.6.4             [Check]    |
|   Plugins             |   Program path   [ Found on your PATH           ]    |
|  AGENTS               |                                                      |
|   All agents          |  NEW SESSIONS                                        |
|   (CC) Claude         |   Model          [ Its own choice             v ]    |
|   (AG) Antigravity  < |   Mode           [ Ask first                  v ]    |
|  LOOK                 |   Open as        [ Same as All agents (Chat)  v ]    |
|   Themes Sidebar Pets |                                                      |
|  HELPERS              |  USAGE METER                              [ ON ]     |
|   Residents Slack     |   Warning from [80] %    Danger from [95] %          |
|  THIS APP             |                                                      |
|   General Privacy     |  PRIVACY                                             |
|   Updates Diagnostics |   Claude's helpers may read these    Not allowed     |
+------------------------------------------------------------------------------+
```

- **All agents** holds the default agent, chat or terminal, hidden tool calls and auto continue, and lists every provider with its state.
- **Claude's page** has the same rows plus Accounts. General loses its Claude and Chat groups.
- **A provider that is not available** is one line under All agents, not a page.

```ts
/** A row on a provider's page. The page, search entries and reset are all drawn from these. */
export type ProviderField =
  | { kind: 'program'; help: string }
  | { kind: 'model' }
  | { kind: 'mode'; own: string }                 // what "its own" means for this program
  | { kind: 'override'; key: 'openAs' | 'newInChat' | 'autoContinue' }
  | { kind: 'startMenus' }
  | { kind: 'accounts' }
  | { kind: 'meter'; pluginId: string }

/** New top-level setting. An absent field means "same as All agents". */
export interface ProviderOptions {
  defaultMode?: ChatPermissionMode
  openAs?: 'chat' | 'terminal'
  newInChat?: boolean
  autoContinue?: boolean
  /** Absent means shown. Claude keeps doing helper work when it is hidden. */
  showInStartMenus?: boolean
}
// in SETTINGS: providerOptions: Partial<Record<ProviderId, ProviderOptions>>, default {}
```

The page draws a field only when the **live** capabilities support it.

**Hiding an agent** works the same for every provider. The last shown agent cannot be hidden, and hiding the default agent moves the default to a
shown one. A hidden agent's sessions stay listed and can be resumed.

#### Accessibility and search

- Off and not found are written in words, not only shown by colour. The badge is decoration.
- An override names the value it inherits: "Same as All agents (Chat)".
- A failed path check is announced and tied to its field.
- Search results include the provider's name. Old section ids keep working as links.

### 4.6 Stored data: migration and downgrade

**One setting is converted** (`claudeBin`). Every other change is additive.

| Data | Change | After going back to v2.0.0 | Half-finished |
| --- | --- | --- | --- |
| `settings.json`, `providers` | Keep entries and a default this build does not know | v2.0.0 still drops ids it does not know; it knows `codex` | File replaced whole |
| `settings.json`, `providerOptions` | New top-level key, default `{}` | Ignored and **kept**. New fields inside `providers` would be dropped, so do not put them there | Same |
| `claudeBin` | Renamed to `providers.claude.binary` by a settings migration, which fills it only when empty. No second copy is kept | v2.0.0 finds `claude` on the `PATH` until the path is typed again; the old file is in the `.v5.bak` it makes | Same |
| `SETTINGS_VERSION` | 4 to 5, for the `claudeBin` migration and the OpenCode id. Raise it again whenever a new id joins `PROVIDER_IDS` | v2.0.0 makes a `.bak` first | Same |
| `session.provider` | None on disk; read unknown values as `'unknown'` | Unchanged | Not applicable |
| `session_native` | New table, with the first provider that has non-UUID ids | Ignored; that provider is unknown there and refused | Row and session written in one transaction |
| `accounts.json` | Leave alone. Another provider's accounts go in a **new file**: an older build would read them as Claude's | New file ignored | Write the file before the rows; a row without its account refuses to start |
| `journals/<provider>/` | None | Kept; v2.0.0's erase skips providers it does not know (C7) | Existing journal rules |

ADR-0029 (D8) says there is no settings version bump. The new ADR replaces that: a renamed key and a new provider id both raise it.

### 4.7 Conformance suite

**A provider is done when it passes the shared cases.** Its author supplies one kit. The cases never name a provider and run against Apiary's real
services, extending `tests/integration/providers/world.ts`.

```text
tests/conformance/   kit.ts  world.ts  gate.ts  gaps.json  cases/  <provider>.test.ts  together.test.ts  remote.test.ts
tests/providers/<id>/   kit.ts  fake.mjs  recordings/*.jsonl  recordings/manifest.json
tests/live/   <id>.live.test.ts  verified.json
```

```ts
/** One turn in neutral words; the fake turns it into the provider's own format. */
export type Step =
  | { say: string } | { think: string }
  | { tool: ToolCall; result: string; failed?: boolean }
  | { askPermission: ToolCall; onAllow: Step[]; onDeny: Step[] }
  | { askQuestion: { text: string; choices: string[] } }
  | { hold: string }                                   // until released; replaces waiting on time
  | { limit: { resetsAtMs: number | null } }
  | { signedOut: true } | { crash: number } | { unknownOutput: true }

export interface ProviderKit {
  id: ProviderId
  /** Written by hand, never imported, so changing the table means changing it here too. */
  declares: ProviderCapabilities
  /** Parts that are null on purpose, and why. */
  nullParts: Partial<Record<string, string>>
  /** Only for a provider with no production code. */
  adapter?: (deps: ProvidersInput) => AgentProvider
  install(dir: string): InstalledFake
  settings(fake: InstalledFake): Partial<AppSettings>
  store(dir: string, conversations: readonly StoredConversation[]): void
  screens: readonly { file: string; reads: ActivityStatus }[] | null
  usage: { recording: string; windows: readonly UsageWindow[] } | null
  accounts: AccountKit | null
  live?: LiveKit
}

export interface InstalledFake {
  binary: string
  script(turns: readonly Step[][]): void
  release(hold: string): void
  received(): readonly Received[]                      // what Apiary asked, in the same neutral words
  /** Anything the real CLI would refuse. Must be empty after every case. */
  complaints(): readonly string[]
}
```

| Area | Shared cases |
| --- | --- |
| Probe and discovery | ready, not found, too old, spends nothing, off but listed, gone is not deleted |
| Chat | new, streams in order, resume after restart, mode, model, stop, message mid-turn, crash mid-turn |
| Failure | **usage limit**, signed out, unknown output, unknown stop reason |
| Permission | allow, deny (the tool did not run), never wider, stop while asked |
| Terminal and surface | new, resume, recorded screens, one surface at a time, held elsewhere |
| Processes and environment | none left at quit, only its own variables |
| Handover | out, in, at a limit **with no process started** |
| Accounts and usage | kept apart, switch, recorded usage, failure |
| Damage | torn end, bad line, empty, half a turn |
| Lifecycle | switched off while open, program removed while open, remove while running |
| Refusals | every capability that is false: refused by name, nothing started |
| Two providers | isolated streams, same id twice, switch both ways |
| Remote | the main cases again, plus a work machine without the program |

**Capabilities must not hide a gap:**

- Nothing is skipped. False runs the refusal case. Needed but not staged **fails**, unless `gaps.json` gives a reason.
- `gaps.json` may list only a provider that is **not released**. Release means it is empty for that provider.
- A capability that no case uses fails the coverage test.
- A provider written from documentation is a **preview**: off by default, labelled so on screen, and allowed in a release without a live check. The gate refuses a
  released provider that has neither a live check nor the preview label.

**A third provider, `echo`,** exists only in tests: not ACP, chat only, with no modes, accounts or usage. It uses the empty `codex` slot,
so production tables stay closed. **Before Codex starts, `echo` needs its own unreleased id.** Non-UUID ids are one listed gap for `echo` until stream 3.2.

**CLI changes.** One release gate covers every released provider. Recordings are made through Apiary's own handshake and scrubbed by an
allowlist of fields. A live run prints changed shapes only. CI cannot run the real `agy`, which needs a signed-in person.

**Cost, estimated:** 40 to 90 s more on a CI job that takes 4 of its 15 minutes, and no new e2e tests.

---

## 5. Parallel implementation plan

### 5.1 Rules for every stream

- **Edit only the files you own.** If another file must change, stop and tell the lead. Two streams in the same wave never own the same file.
- **At most six agents at once.** Wave 0 has nine streams, so start six and add the rest as places free up.
- **Long suites run on GitHub.** Push the integration branch and start `ci.yml` on it by hand. Run only your own tests locally.
- **The lead owns `package.json`, `package-lock.json` and `CHANGELOG.md`.** Streams put their changelog text in their report. The lead adds the version when
  merging. The one exception is 0.8, which may edit `package.json` scripts.
- **Test files:** you own the tests named after your source files, plus any new ones. `tests/fixtures/fake-agy.mjs` belongs to 0.8 in wave 0 and to 1.2 after that.
- **Every behaviour fix starts with a failing test.** Pure moves say so with `No-Red-Test-Reason:`.
- **Check file size first.** The limit is 400 code lines; `src/main/index.ts` has about 364 and `src/main/providers/antigravity/acpEngine.ts` about 350.
- No agent runs the real `claude` or `agy`, except 0.9 (`/usage` only, which calls no model) and 3.3. Never add to a baseline or allowlist to pass a check.

**Checks for every stream,** besides its own:

```sh
npm run typecheck && npm run lint
npm run test:unit
```

**At the end of each wave, the lead runs** `npm test`, `npm run test:component` and `npm run test:e2e:smoke`, and `npm run ui:review` for visible changes.
The full `npm run test:e2e` runs in CI.

### 5.2 Order

```text
Wave 0  Fix what is broken      0.1 .. 0.9 in parallel, no shared files
           |
Wave 1  Foundation              1.1 core (one owner, in steps)
           |                    1.2 conformance and 1.3 contract start after step 1 of 1.1
           |
        GATE: Claude and Antigravity pass the conformance suite
           |
Wave 2  Refactor                2.1 .. 2.6 in parallel
           |
Wave 3  Ready for new CLIs      3.1 .. 3.3 in parallel
           |
Wave 4  Codex, then OpenCode    from documentation, as previews
```

Every wave leaves the branch working. **The owner chose one release for all of it,** so nothing ships until wave 4 is merged.

### 5.3 Wave 0: fix what is broken

No dependencies between streams.

#### 0.1 Prompt safety and schedules (H1, H3, L1)

- **Owns:** `src/main/terminals/terminalService.ts`, `src/main/app/scheduleContainer.ts`, `src/main/schedule/scheduleService.ts`,
  `src/main/app/continuityContainer.ts`, `src/renderer/features/transcript/useComposerSend.ts`
- **Tasks**
  1. In `sendPrompt`, refuse when the screen is waiting for an answer. Check before the paste **and again before Enter**, since a box can open in between.
  2. A refused scheduled message stays scheduled and retries, or becomes a notice. It is never lost.
  3. The chat box says the terminal is waiting for an answer, and keeps the typed text.
  4. Load the schedule file in the constructor. Keep `start()` for reconciling and timers.
  5. Mark a due message as sending, and remove it only once sent. After a crash in between, show a notice instead of sending twice.
- **Verify:** `npm test -- tests/unit/terminalService.test.ts tests/unit/schedule`

#### 0.2 Git limits, watcher, updater (H2, L3, L4)

- **Owns:** `src/main/git/branchOps.ts`, `src/main/git/gitService.ts`, `src/main/exec/run.ts`, `src/main/sessions/sessionWatcher.ts`,
  `src/main/update/updateService.ts`
- **Tasks**
  1. Give actions a person starts a limit of minutes; keep 15 s for polled reads. Choose by subcommand inside `createBranchExec`, so its caller does not change.
  2. Say "timed out after N s" in `run.ts`.
  3. After a failed `worktree add`, check `git worktree list --porcelain` before reporting failure.
  4. Listen for watcher errors, and log each folder once.
  5. Clear the update timer before arming it again.
- **Verify:** `npm test -- tests/unit/branchOpsExec.test.ts tests/unit/gitService.test.ts tests/integration/branchOps.test.ts tests/unit/sessionWatcher.test.ts tests/unit/updateService.test.ts`

#### 0.3 Files that must not lose data (C6, H6, H7)

- **Owns:** `src/main/fs/atomicWrite.ts`, `src/main/accounts/claudeJsonSync.ts`, `src/shared/settings/providers.ts`, `src/main/settings/settingsService.ts`
- **Tasks**
  1. Write until every byte is written, as `src/main/fs/journalFile.ts` does.
  2. Leave an account file alone when it exists but does not parse. Write only on a real change, and keep mode 600.
  3. Keep unknown provider entries and an unknown default in a main-only field, and merge them back on every write. They cannot stay in the `providers` map, which a save from the
     renderer replaces.
  4. Replace the "downgraded" test with one that uses an id this build does not know.
- **Verify:** `npm test -- tests/unit/accounts/claudeJsonSync.test.ts tests/unit/settingsService.test.ts tests/unit/providers/providerSettings.test.ts tests/unit/jsonStore.test.ts`

#### 0.4 Session lifecycle (C1, C7, H5, L2)

- **Owns:** `src/main/sessions/sessionActions.ts`, `src/main/app/servicesContainer.ts`, `src/main/app/privacyTargetsContainer.ts`,
  `src/main/privacy/retentionSweeper.ts`, `src/main/providers/conversationSync.ts`, `src/main/chat/chatService.ts`
- **Tasks**
  1. Lift the `isOpen` question out of `privacyTargetsContainer.ts` and ask it in `removeSession` too.
  2. Make `trim` say whether it trimmed. Count only what was done, and report what is left.
  3. In `switchAccount`, respawn every terminal that `terminalsOf(sessionId)` finds.
  4. Check that the folder exists before ending a terminal.
- **Verify:** `npm test -- tests/unit/sessionActions.test.ts tests/unit/chatService.test.ts tests/unit/privacy/retentionSweeper.test.ts tests/unit/providers/conversationSync.test.ts tests/integration/removeSessionErases.test.ts`

#### 0.5 Wrong agent and hidden chats (U1, U2, U10)

- **Owns:** `src/renderer/app/useSessionStarters.ts`, `src/renderer/features/folderBrowser/useFolderBrowserRequest.tsx`,
  `src/renderer/features/pane/SessionBody.tsx`, `src/renderer/features/terminal/TerminalView.tsx`, `src/renderer/features/terminal/terminalKeys.ts`
- **Tasks**
  1. Carry the chosen agent through the remote folder request.
  2. Write a component test for U2 **with default settings** first, to confirm the finding. Then show the chat whenever the session has a live one.
  3. Find a pending tab's provider with `tabProvider`, not a fallback to Claude.
- **Verify:** `npm run test:component -- tests/component/folderBrowser.test.tsx tests/component/providerTabs.test.tsx tests/component/providerSwitchDialog.test.tsx tests/component/claudeSuspend.test.tsx`

#### 0.6 Honest Antigravity turns (C2, C3, C4)

- **Owns:** `src/main/providers/antigravity/acpEvents.ts`, `src/main/providers/antigravity/acpEngine.ts`, `src/main/providers/antigravity/probe.ts`,
  `src/main/sessions/noteDelivery.ts`, `src/shared/domain/chatEvents.ts`, `src/shared/domain/chat.ts`, `src/shared/chatFold.ts`,
  `src/shared/domain/provider.ts`, `src/renderer/features/chat/TurnEnding.tsx`, `src/renderer/features/chat/AgentChip.tsx`, `src/renderer/features/settings/controls/providerSwitch.tsx`, and new files in `tests/fixtures/agy/`
- **Tasks**
  1. At the end of a turn, read a lone or trailing `⚠` line as a failure, and recognise quota wording. Match whole lines only, so an agent quoting an error is not misread.
  2. Add `resetsAtMs` to the end of a turn, and show it.
  3. Refuse a handover note on the provider's own failure, not on Claude's sentence.
  4. When a turn ends with nothing shown and updates were dropped, say so with the version.
  5. Add a `too-old` readiness for `agy` before 1.6.1, with how to update.
- **Note:** fixtures written from upstream issues are marked as written by hand until one real failure is recorded (decision 6).
- **Verify:** `npm test -- tests/unit/providers/acpEvents.test.ts tests/unit/providers/antigravityEngine.test.ts tests/unit/providers/providerSwitch.test.ts`

#### 0.7 Quit, startup and menu (H4, L5, L6, U11)

- **Owns:** `src/main/index.ts`, `src/main/app/menu.ts`, `src/main/app/backgroundWork.ts`, `src/main/app/stopOrder.ts`,
  `src/main/slack/slackApi.ts`, `src/main/slack/slackBridge.ts`, `src/main/ipc/handlers/residents.ts`
- **Tasks**
  1. Put a time limit on Slack requests, and abort them on stop.
  2. Limit each quit step; log a failure and carry on, so terminals and the database always close.
  3. Run without OS jobs when the schedule script cannot be written.
  4. Check for quitting after the first scan.
  5. Show an error when a new session in a folder fails, and pass the picker its title. Choosing the agent there comes in 2.6.
- **Verify:** `npm test -- tests/unit/slack`

#### 0.8 Tests that can fail (Q1, Q2, Q4, Q8, L7)

- **Owns:** `tests/fixtures/fake-agy.mjs`, `tests/integration/fakeAgy.test.ts`, `tests/integration/providers/`, `tests/e2e/providers.spec.ts`,
  `tests/e2e/providerPrograms.ts`, `tests/agy-compat/`, `scripts/release.mjs`, `scripts/claude-compat.mjs`, `scripts/claude-compat.d.mts`,
  a new `scripts/provider-compat.mjs`, `tests/unit/release.test.ts`, a new architecture test for `MAIN_EDGES`, `CLAUDE.md`
- **Tasks**
  1. Make the fake check the session, mode, option and prompt shape, and branch on allow or deny. Record complaints, and assert there are none.
  2. Assert what Apiary sent for Allow and for Deny.
  3. Record a version only after a complete, passing live run.
  4. Gate the release on every released provider, with a test that each has a row. The first run will need a live `agy` check (decision 6).
  5. Build the e2e guard from the provider table.
  6. Relaunch in the existing provider e2e test, and check that both tabs come back.
- **Verify:** `npm test -- tests/unit/release.test.ts tests/integration/fakeAgy.test.ts tests/integration/providers`, then `npm run test:e2e:smoke`

#### 0.9 Usage meter without the token (decision 4)

- **Owns:** `src/main/statusBar/claudeUsage/`, `src/main/statusBar/builtin.ts`, `src/main/plugins/pluginService.ts`, `src/main/settings.ts`,
  `src/main/app/config.ts`, `eslint/sanctioned.js`, `docs/adr/`, `src/main/statusBar/CLAUDE.md`, `src/main/statusBar/remoteClients.ts`
- **Tasks**
  1. Read the limits from the installed program: `claude -p "/usage" --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --tools "" --settings '{"disableAllHooks":true}'`.
     Measured on 2.1.358: about 4 s, no model call, no cost, and no session saved. The `assistant` line carries `usage_report.rate_limits.limits`.
  2. Run it once per account through `AccountService.launchEnv`, from one fixed folder, never two at once for an account.
  3. Delete the token read, the endpoint call and the consent that only they needed. Keep the strict privacy mode's hold on it.
  4. Keep the last answer when a run fails, and say when Claude Code is too old to report usage.
  5. Replace ADR-0019 with a new one, and the two lint rules with one that forbids naming the token or the endpoint anywhere.
- **Verify:** `npm test -- tests/unit/claudeUsage.test.ts tests/unit/claudeUsageAccounts.test.ts tests/unit/claudeUsageLimitHits.test.ts tests/unit/statusBarRegistry.test.ts tests/integration/pluginBar.test.ts`

### 5.4 Wave 1: foundation

#### 1.1 Core contracts and registry (C5, C8, C9, C10, Q5, part of U13)

- **Needs:** wave 0 merged.
- **One owner, steps merged in order.** These files are too connected to split.
- **Owns**
  - `src/shared/domain/ids.ts`, `src/shared/domain/session.ts`, `src/shared/domain/provider.ts`, new `src/shared/providers/`
  - `src/main/providers/`
  - `src/main/store/`, `src/main/app/`, `src/main/chat/`, `src/main/terminals/`, `src/main/pty/`
  - `src/main/schedule/scheduleService.ts`, `src/main/sessions/sessionActions.ts`, `src/main/continuity/interruptedWork.ts`, `src/main/claude/`, `src/main/accounts/accountService.ts`
  - `.dependency-cruiser.cjs`, `tests/unit/architecture/capabilitiesAreRead.test.ts`
  - Lines in any other `src/` file that stop compiling because of these changes, and nothing else in them
- **Steps**

| Step | Work | Unblocks |
| --- | --- | --- |
| 1 | **Test seam:** an optional adapter passed through `src/main/app/container.ts` and `src/main/app/servicesContainer.ts` to `createProviders`. Choose journals and selectable providers by adapter, not name | 1.2, 1.3 |
| 2 | **Honest unknown:** `ProviderId \| 'unknown'` on stored rows and what crosses to the renderer. Delete the `codex` stand-in. Decide each `?? 'claude'` the compiler finds. Badge "?" with no actions | Codex |
| 3 | **Descriptors:** add `src/shared/providers/`, and move the shared tables into it. Split `policy` from `residents`, and `rename` into three. Add the `checking` readiness to the type and every table keyed by it | 2.4, 2.5, 2.6 |
| 4 | **One source:** `registry.capabilities(id)`, used everywhere in main. Read `import` and `changeSurface`, or delete them. Stop counting reads inside a provider's own folder (Q5) | 2.3 |
| 5 | **Neutral contract:** `AgentProvider`, a neutral `LaunchPolicy`, optional chat parts, `ProviderContext`, `ProviderModule`, and the `ProcessTable` type. Refuse `sendNow` and `stopTask` in words | All of wave 2 |

- **Security:** step 5 changes how restrictions become Claude's flags. The existing investigation and turn-guard tests must pass **unchanged**, and a second reviewer reads that diff.
- **Verify:** `npm test -- tests/unit/providers tests/integration/providers tests/integration/providerWiring.test.ts tests/integration/providerStore.test.ts tests/integration/sessionStore.test.ts`

#### 1.2 Conformance suite

- **Needs:** step 1 of 1.1. When step 5 lands, adjust the type names in `kit.ts`.
- **Owns:** new `tests/conformance/` and `tests/providers/`, `tests/integration/providers/`, `tests/fixtures/fake-agy.mjs`, `tests/fixtures/fake-claude-chat.mjs`
- **Tasks**
  1. Build the kit, world, gate and coverage test.
  2. Write `echo` first, then the Antigravity and Claude kits.
  3. Move existing integration tests into shared cases. Delete a copy only once the shared case passes for both providers.
  4. Add the usage-limit, two-provider, lifecycle and damage cases.
- **Verify:** `npm run test:integration -- tests/conformance`
- **Gate for wave 2:** Claude and Antigravity pass, and neither appears in `gaps.json`.

#### 1.3 Two providers in the contract (Q3)

- **Needs:** step 1 of 1.1.
- **Owns:** `tests/contract/`, `tests/component/fake/`, `tests/component/providersKit.ts`, `tests/component/providerFixtures.ts`, `tests/integration/support/`
- **Tasks**
  1. Add clauses that switch the provider on, start a chat and a terminal, list, switch, refuse a fork and a move, and switch off again.
  2. Run them on the fake, on real main and through a remote window.
  3. Add a work machine without the program.
  4. Reduce the hand-made fixtures to thin helpers.
- **Verify:** `npm run test:integration -- tests/integration/remoteContract.test.ts tests/integration/remoteContract2.test.ts`, then `npm run test:component`

### 5.5 Wave 2: refactor and new settings

All six need 1.1 finished and the conformance gate passed.

#### 2.1 Shared ACP engine (C11, C12)

- **Owns:** `src/main/providers/acp/`, `src/main/providers/antigravity/`, `eslint/sanctioned.js`, `src/shared/domain/chat.ts`,
  `src/shared/ipc/contract/chat.ts`, `src/renderer/features/chat/PermissionCard.tsx`
- **Tasks**
  1. A pure move of the engine, events, forms and cards to `acp/`, with no behaviour change.
  2. Introduce the dialect. Keep only what is Antigravity's in `antigravity/`.
  3. Pass the agent's own permission options through, and return the chosen id. Keep three buttons when each kind appears once. Main checks that the id was offered.
  4. Move `agy`'s process scan into its `processes` part, on the shared `ProcessTable`.
  5. Extend the lint rule so each ACP agent has one starting place.
  6. Add a typed error code to the chat state for a lost conversation and a missing program. **Merge this first:** 2.5 uses it.
- **Verify:** `npm test -- tests/unit/providers tests/conformance`

#### 2.2 Registry-driven wiring (C14, C17, U6)

- **Owns:** `src/main/app/providersContainer.ts`, `src/main/providers/helperAccess.ts`, `src/main/statusBar/`, `src/main/plugins/pluginService.ts`,
  `src/main/exec/childEnv.ts`, `src/main/exec/loginShell.ts`, `src/main/pty/ptyManager.ts`, `src/main/app/config.ts`
- **Tasks**
  1. Build journals, reports, consent and meters in a loop over the modules.
  2. Make one generic usage-meter plugin. Keep the id `antigravity-usage`, which stores the person's choice.
  3. Apply each module's environment rules after the login shell, for chat and terminal. Test with a value exported from a shell profile.
  4. Hold back the Claude usage question until Claude is ready.
  5. Warn when an inherited `CLAUDE_CONFIG_DIR` points into Apiary's own accounts folder. Do not strip it.
- **Contract with 2.1:** 2.2 exports the environment wrapper from `src/main/exec/loginShell.ts` first; 2.1 then uses it in `acp/`.
- **Verify:** `npm test -- tests/unit/providers/helperAccess.test.ts tests/unit/statusBarRegistry.test.ts tests/integration/pluginBar.test.ts tests/conformance`

#### 2.3 One answer to "is it running?" (C13)

- **Owns:** `src/main/claude/live/`, `src/main/claude/trackerAccounts.ts`, new `src/main/exec/processTable.ts`, `src/main/app/servicesContainer.ts`,
  `src/main/chat/chatService.ts`, `src/main/sessions/sessionActions.ts`, `src/main/providers/capabilityRefusals.ts`
- **Tasks**
  1. Read the process table once, and give it to every provider's `scan`.
  2. Use the merged result for the catalogue, the conflict check and the remove guard.
  3. Offer "Open anyway" for every provider, or refuse for all with the same words.
- **Verify:** `npm test -- tests/unit/chatService.test.ts tests/unit/sessionActions.test.ts tests/conformance`

#### 2.4 Settings and privacy (U5, U7, U8)

- **Owns:** `src/shared/settings/`, `src/main/settings.ts`, `src/main/settings/`, `src/main/chat/chatLaunch.ts`, `src/renderer/features/settings/`,
  `src/main/privacy/retentionSweeper.ts`, `src/main/providers/conversationSync.ts`
- **Tasks**
  1. Add `providerOptions` and `effective()`, which gives a provider's own value or the shared one. Move `claudeBin` to `providers.claude.binary` with a migration (settings version 5), and delete the old key everywhere.
  2. Build the All agents page and the descriptor-drawn provider pages.
  3. Generate their search entries, as plugins do today.
  4. Use the checked path field for Claude too, and trim it.
  5. Generate one privacy row per provider from its recipient. The clean-up treats every provider's chats the same, and Settings says so in one general sentence, including that a copy may be the only one left.
  6. Add "Show in start menus" to every provider's page, with the two rules in section 4.5.
  7. Test that a new provider id raises `SETTINGS_VERSION`, starting from the ids in v2.0.0.
- **Uses:** `useHelperReady()` from 2.5, with its signature agreed first.
- **Verify:** `npm test -- tests/unit/settings.test.ts tests/unit/settingsSchema.test.ts tests/unit/settingsService.test.ts tests/unit/providers/providerSettings.test.ts`, then `npm run test:component -- tests/component/providersSettings.test.tsx tests/component/settingsSearchIndex.test.tsx tests/component/settingsSearchControls.test.tsx tests/component/privacySection.test.tsx`

#### 2.5 Real readiness (U3, U4)

- **Owns:** `src/main/providers/registry.ts`, `src/main/providers/claude/`, `src/main/app/backgroundWork.ts`, `src/shared/domain/provider.ts`,
  `src/renderer/features/git/NewWorktreeDialog.tsx`, `src/renderer/features/chat/ChatError.tsx`, new `src/renderer/state/helperReady.ts`
- **Tasks**
  1. Probe Claude with `--version`, honouring its path setting.
  2. Use the `checking` readiness from 1.1. Probe switched-on providers after the first window is ready, and after a failed start.
  3. Use the first agent that can start in the worktree dialog.
  4. Show one "Claude was not found. Set it up" state, with a button. `useHelperReady('utility' | 'assistant')` gives it to residents, Slack, pets and themes.
  5. In `ChatError`, use the error code from 2.1 instead of comparing a sentence.
- **Verify:** `npm test -- tests/unit/providers/registry.test.ts`, then `npm run test:component -- tests/component/providerNewSession.test.tsx tests/component/providersStore.test.tsx`

#### 2.6 A provider-neutral interface (C10 in the renderer, U9, U12, the rest of U13)

- **Owns:** `src/renderer/features/` except `settings/`, `chat/PermissionCard.tsx`, `chat/ChatError.tsx` and `git/NewWorktreeDialog.tsx`;
  `src/renderer/ui/`; `src/renderer/theme/`; `src/renderer/app/`; `src/renderer/state/` except `helperReady.ts`; `src/main/index.ts`; `src/main/app/menu.ts`
- **Tasks**
  1. One `useProvidersInUse()`: switched on, open, or listed. Use it for badges everywhere.
  2. Read live capabilities, never the static table. Add a lint rule in the same style as the others; 2.1 owns `eslint/sanctioned.js`, so give it the entry.
  3. Correct the wrong names, using the table in the UI report.
  4. Offer "Switch on Antigravity…" on a session of a provider that is off.
  5. Let File > New Session in Folder choose an agent.
  6. Prepare for five providers: put the focused session's meter first, collapse the rest, and never hide a warning. Use a list instead of buttons above three agents.
  7. Replace the empty state with what was found on this computer.
  8. Leave a hidden agent out of every start menu (`showInStartMenus`, from 2.4).
- **Verify:** `npm run test:component`, then `npm run ui:review` and look at the screenshots

### 5.6 Wave 3: ready for new CLIs

#### 3.1 Open models and efforts (C15)

- **Owns:** `src/shared/domain/chat.ts`, `src/shared/ipc/argGuards.ts`, `src/main/chat/chatLaunch.ts`, `src/shared/settings/providers.ts`, `src/shared/providers/`,
  `src/renderer/features/chat/ModelPicker.tsx` and the effort picker
- **Tasks**
  1. Accept a wider, length-limited model id over IPC. Then require in main that the provider listed it or its pattern allows it.
  2. **Keep Claude's strict pattern for Claude**, whose id reaches a shell command.
  3. Make efforts `{ id, label }` from the provider.
- **Verify:** `npm test -- tests/unit/chatSettings.test.ts tests/unit/providers tests/conformance`

#### 3.2 Session ids from any provider (C16)

- **Owns:** `src/main/store/`, `src/main/providers/conversationSync.ts`, `src/shared/domain/ids.ts`, `src/shared/domain/session.ts`,
  `src/renderer/state/sessionBusy.ts`, `src/main/app/scheduleContainer.ts`
- **Tasks**
  1. Add `session_native`, written in the same transaction as the session.
  2. Translate ids only between the adapter and `ConversationSync`.
  3. Log a conversation that cannot be added; never skip it silently.
  4. Remove `echo`'s id gap.
- **When:** needed before OpenCode, not before Codex if its thread ids prove to be UUIDs.
- **Verify:** `npm test -- tests/integration/sessionStore.test.ts tests/integration/providerStore.test.ts tests/conformance`

#### 3.3 Live checks and recordings (Q6, Q7)

- **Quota:** the owner agreed to under ten short `agy` prompts and a few cents of Haiku.
- **Owns:** new `tests/live/` and `scripts/capture-provider.mjs`, `scripts/provider-compat.mjs`, `tests/agy-compat/`, `tests/claude-compat/`, the two compat configs, `tests/providers/*/recordings/`
- **Tasks**
  1. Run the live cases through the real engine, free ones first, with fewer than ten `agy` prompts.
  2. Capture through Apiary's own handshake, scrub by allowlist, and record version and date.
  3. Record one real `agy` failure, which settles C2.
  4. Check Claude's permission prompt live, and what a paste and Enter do on an open box (H1).
- **Verify:** `npm run test:agy-compat` and `npm run test:claude-compat`, run once by the lead

### 5.7 Wave 4: new providers

The owner agreed to both, **written from the public documentation, with nothing installed.** Neither program can be run here, so both ship as previews (section 4.7).

**Before Codex:** give `echo` its own unreleased id. Each module names the documentation version it was written from, and reads anything unknown as an honest failure.

**Codex:**

1. Its own module in `src/main/providers/codex/`, with a native client. It leaves out the `jsonrpc` header that Apiary's ACP reader requires, so share the pattern, not the parser.
2. The journal route for history. Its files are in dated folders that do not fit `SessionSource`.
3. A private server at first, a minimum version, and stable methods only.
4. One account. More accounts later, with one `CODEX_HOME` each, in a new file.
5. Do not switch accounts automatically at a usage limit: OpenAI's sign-in terms forbid rotating accounts around limits.

**OpenCode 2:** an ACP dialect. Needs 3.1 and 3.2. Raise `SETTINGS_VERSION` with its id.

**A provider is released when** its conformance kit has no gaps, its live check has passed on a recorded version (or it is a preview), its consent and privacy rows exist, and its UI states pass the UI audit.

### 5.8 Documentation

The lead updates these as each wave merges:

- A new ADR: descriptors, `AgentProvider`, ACP as an adapter type only, and the exception to D8 in ADR-0029.
- `docs/architecture/providers.md`, which says nothing branches on the agent and that any ACP agent can use `startAcp`. Neither is true yet.
- `src/main/providers/CLAUDE.md` and the map in `CLAUDE.md`.
- `docs/environment.md`, if a new file appears in the data folder.
- `README.md`: Apiary is for coding agents in general, not only Claude Code. Say which are supported, which are previews, and what only Claude can do.

---

## 6. Decisions made by the owner

Answered on 2026-12-26. Two differ from what this review recommended, and the plan above follows the owner.

| # | Question | Decision | Stream |
| --- | --- | --- | --- |
| 1 | Should Antigravity chat copies survive the 30-day clean-up? | **No.** Every provider's chats are treated the same | 2.4 |
| 2 | May someone hide Claude from the start menus? | **Yes, and any other provider too,** through one general option | 2.4, 2.6 |
| 3 | Keep the stored name `claudeBin`? | **No.** Rename it to the general form, with a migration | 2.4 |
| 4 | Keep reading Claude Code's token for the usage meter? | **Replace it.** Found: `claude -p "/usage"` reports the same limits, calls no model, and Apiary never sees the token | 0.9 |
| 5 | Build Codex next? | **Yes** | Wave 4 |
| 6 | May live checks spend a small amount of quota? | **Yes** for `agy` and Claude. Nothing is installed: Codex and OpenCode come from documentation only | 3.3, Wave 4 |

**Still open, and outside decision 4:** an added Claude account can hold a token from `claude setup-token`, which the person pastes in themselves. That is Claude
Code's documented way to sign a script in, so this plan leaves it alone.

Everything ships as **one release**, and long test runs happen on GitHub.

---

## 7. What was not covered

- **Not run:** the app, the real `claude` or `agy`, the component, e2e, Docker and packaged suites, and anything on Linux.
- **To confirm first:** U2 with a component test, C2 with one recorded `agy` failure, and H1 against the real `claude`.
- **Read lightly or not at all:** the proactive engine, most resident and Slack desk code, knowledge, the search worker, pets, plugins, the SSH tunnel, and most IPC handlers.
- **Outside facts not verified:** Grok Build's session format and terms, OpenCode's terms, and any OpenAI policy on wrapping the Codex program.
- **Estimates, not measurements:** CI time for the conformance suite, and how five usage meters fit in the status bar.
