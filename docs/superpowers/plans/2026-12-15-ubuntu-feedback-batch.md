# Ubuntu feedback batch (1.112.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the eight items of `docs/superpowers/specs/2026-12-15-ubuntu-feedback-batch-design.md` as Apiary 1.112.0.

**Architecture:** Eight independent changes across main, shared, renderer and the vendored tka program. Each task works in its own worktree off `r112/feedback`; the lead merges each, then squashes the branch into one 1.112.0 commit on main.

**Tech Stack:** Electron 45, React 19, strict TypeScript, vitest (unit/integration), Playwright component tests (Chromium, `tests/component/fakeApiary.ts`), Python 3 stdlib (tka), Docker (item 8's test bed).

## Global Constraints

- Read the root `CLAUDE.md` and the nested `CLAUDE.md` of every folder you touch before editing; their rules are enforced by `npm run lint`.
- Do **not** bump the version or edit `CHANGELOG.md`: the lead squashes the branch into one 1.112.0 commit with its changelog.
- Commit on your task branch only (Conventional Commit subject, `type(scope): summary`, no version in it, no AI attribution). Never push, tag, `git stash`, `--no-verify`, or bare `pkill`.
- Never run the real `claude` binary; tests use the existing fakes.
- Never touch the maintainer's Apiary userData (`~/Library/Application Support/Apiary`, `~/.config/apiary`).
- Done means: `npm run typecheck && npm run lint` pass in your worktree, the tests named in your task pass, and at least one of them fails on the base `src/` (the Stop hook's `testsFailOnBase` check).
- A renderer change a person sees gets a UI scenario under `tests/component/ui/` that passes the audit (`.claude/skills/ui-review/SKILL.md`).
- No baseline or allowlist may grow. No new `eslint-disable`. No raw control bytes. One definition per helper, constant and regex (`duplicateSymbols`).
- Copy is plain English, short sentences, no "simply"/"just"; a menu or tooltip description is one sentence.
- Output discipline: never print a whole test suite's output into your context; run single files, tail failures.

## Waves

| Wave | Tasks (parallel) | Why this order |
| --- | --- | --- |
| 1 | T1, T2, T3, T4, T5, T6 | disjoint files |
| 2 | T7 | touches `PopupTabs.tsx`, `residentMenu.ts`, kinds and `shared/domain/residents.ts`, which T8 also touches |
| 3 | T8 | needs T4's `tka list --json` and T7's tab descriptions |

---

### Task 1: Linux wording in Accounts, and session matches only for a lookup (items 1, 2)

**Files:**

- Modify: `src/renderer/features/settings/sections/AccountsSection.tsx:20`
- Modify: `src/main/residents/instantMatches.ts` (`LOOKUP_RE`, `instantMatchPolicy`)
- Test: `tests/unit/residents/instantMatches.test.ts` (extend or create), a component test for Accounts on Linux (extend the existing accounts component test, find it with `grep -rln "Claude login" tests/component`)

**Interfaces:** Consumes `thisComputerName()` from `src/renderer/state/settingsStore.ts`. Produces nothing new.

- [ ] **Step 1: failing tests.**
  - Accounts: with `asLinux()` (`tests/component/platform.ts`) the main account's line reads `This computer's Claude login · <email>`; on the default (Mac) it still reads `This Mac's Claude login · <email>`.
  - `instantMatchPolicy` returns `{ kind: 'none' }` for the maintainer's real message: `"There were two failures in the nightly of paratoo. And prossible bugs. You could have investigated these and let me know via slack as proactivity that is built on to you. Would it be possible to do this by yourself next time? Have a look at both nightlies in the morning like 7AM work days. Only let me know via slack potential bugs via slack. You could use release page to find these issues and dispach agens with actual code access and pull artifacts to get to the bottom of these issues rather than just looking into code side."`
  - Still `lookup` for: `"Open the session for the API design"`, `"Where did we discuss the API interface design?"`, `"find the session about auth"`, `"which session had the flaky test"`, `"bring up the pets work"`.
  - Still `refs` for `"Open the session for !1175"` and for a long message containing `!1175`.
  - `none` for `"Can you find out why the build failed and fix it?"` (an instruction, not a session lookup) and for any message over 12 words without a ref.
- [ ] **Step 2:** run them, see them fail.
- [ ] **Step 3: implement.** A lookup is a message of at most 12 words whose start matches:

```ts
/** A message asks for a session when it is short and opens by asking for one. */
const LOOKUP_START_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:open|bring up|pull up|show me|find the session|find my session|which session|where did|where was|look for|the session)\b/i
const LOOKUP_MAX_WORDS = 12
```

  `instantMatchPolicy`: refs first (unchanged); then `none` unless the word count ≤ `LOOKUP_MAX_WORDS` and `LOOKUP_START_RE` matches. Remove the old `LOOKUP_RE`; update the doc comment on `InstantMatchPolicy`. Keep the three popup `EXAMPLES` in `ResidentConversation.tsx` working (test them).

- [ ] **Step 4:** `AccountsSection.tsx`: `` `${thisComputerName()}'s Claude login · ${who}` ``.
- [ ] **Step 5:** tests pass, typecheck, lint; commit `fix(residents): show session matches only for a short lookup, and name this computer on Linux in Accounts`.

### Task 2: A streaming answer stays below what was sent during it (item 5)

**Files:**

- Modify: `src/renderer/state/residentChat.ts` (`upsertMessage`)
- Modify: `src/main/residents/residentChat.ts` (`endTurn`, around line 455)
- Test: `tests/unit/residentChatUpsert.test.ts` (new, or extend the existing test of `upsertMessage`: `grep -rln upsertMessage tests`), `tests/unit/residents/` test for `endTurn`'s `at`, a component test in `tests/component/residentPopup.test.tsx`

**Interfaces:** `upsertMessage(messages: readonly ResidentMessage[], message: ResidentMessage): ResidentMessage[]`, same signature.

- [ ] **Step 1: failing unit test with the real sequence** read from the work machine: `[u1 'Run one MR desk cycle.' at T]`, push `a1 {streaming:true, text:'Tom retargeted'}`, push `u2 're "Tom asked…'` (not streaming), push `a1 {streaming:true, text:'…longer'}`, push `a1 {streaming:false}`. Expected order after each push of `a1`: `[u1, u2, a1]`. Also: an update to a non-streaming existing message (e.g. a note edited) stays in place; a new message appends.
- [ ] **Step 2:** see it fail.
- [ ] **Step 3: implement:**

```ts
/**
 * The history with `message` added, or replacing the one with its id. A streamed answer (streaming, or the
 * update that finishes it) moves after everything else, which is where main saves it: a message sent while it
 * streamed stays above it.
 */
export function upsertMessage(messages: readonly ResidentMessage[], message: ResidentMessage): ResidentMessage[] {
  const at = messages.findIndex((m) => m.id === message.id)
  if (at < 0) return [...messages, message]
  const was = messages[at]
  if (message.streaming || was?.streaming === true) return [...messages.filter((m) => m.id !== message.id), message]
  return messages.map((m, i) => (i === at ? message : m))
}
```

- [ ] **Step 4: main stamps the finish time.** In `endTurn`, `const done: ResidentMessage = { ...turn.message, text, at: Date.now(), streaming: false }`. Unit test with a fake clock: a turn started at T, text at T+40 s, ended at T+50 s gives `at === T+50s`. Check nothing reads the old `at` as the turn's start (`grep -rn "message.at" src/main/residents`).
- [ ] **Step 5: component test:** emit `residentMessage` pushes in the real order; the user's mid-turn question renders above the answer (compare DOM order of `data-testid`s).
- [ ] **Step 6:** pass, typecheck, lint, commit `fix(residents): keep a streaming answer below a message sent during it, stamped when it finished`.

### Task 3: Regent creates repeating routines (item 3)

**Files:**

- Modify: `src/main/residents/mcp/goalTools.ts` (new tools `set_routine`, `list_routines`; `remind_me_at` description)
- Modify: `src/main/residents/mcp/toolKit.ts` (`ProactiveControl` gains `routines(): Routine[]` and `setRoutine(r: RoutineInput): Routine | string`)
- Modify: `src/main/app/proactiveControl.ts` (implement both through `d.settings()` / `d.saveSettings()`)
- Modify: Regent's prompt (find it: `grep -rn "remind_me_at" src/main/residents resources/residents/regent`) to say: for anything that repeats, use `set_routine`; `remind_me_at` is a single check back.
- Modify: `src/main/proactive/CLAUDE.md` (one line on `set_routine`)
- Test: `tests/unit/residents/mcp/routineTools.test.ts` (new), `tests/unit/proactive/` for the control

**Interfaces:**

- `RoutineInput = { id?: string; name: string; days: number[]; time: string; instructions: string; allowsInvestigate?: boolean }`
- `set_routine` arguments as `RoutineInput`; answer `Routine <id> saved: <name>, <days> at <time>.`
- `list_routines` answer: one line per routine: `<id> · <name> · <enabled|off> · <days> <time>`.

- [ ] **Step 1: failing tests** (parse): unknown key refused; `name` 1–80 chars; `days` a non-empty array of distinct integers 0–6; `time` `HH:MM` 00:00–23:59; `instructions` 1–2000 chars; `id` must name an existing non-builtin routine (`builtin` set refuses: "built-in routines are edited in Settings."). Run: refused when `deps.residents.currentOrigin(residentId)` is `proactive` (answer: "A routine is made only when the person asks for it."). Add: new id (`randomUUID().slice(0, 8)` or the codebase's id helper), `enabled: true`, `allowsInvestigate` default false, saved with `saveSettings({...s, routines: [...s.routines, r]})`; at 30 routines refuse ("at most 30 routines"). Replace keeps `id`, `enabled` and `builtin` and swaps the rest. The saved settings pass `isProactiveSettings`.
- [ ] **Step 2:** fail. **Step 3:** implement following the `remind_me_at` pattern (`tool<…>({ name, capability: OFFER, description, inputSchema, parse, run })`). Description of `set_routine`: "Create or change a routine: a check that repeats on the given weekdays at a local time (HH:MM), with the instructions you will follow each time. Use it whenever the person asks for something regular; it shows in Settings → Proactive → Routines." `remind_me_at` description gains: "For something that repeats, use set_routine instead."
- [ ] **Step 4:** prompt line, CLAUDE.md line. **Step 5:** pass, typecheck, lint, commit `feat(proactive): Regent creates and edits repeating routines with set_routine`.

### Task 4: tka keeps notes and a backlog, and lists as JSON (items 6 data, 4 copy)

**Files (all under `resources/residents/tka/`):**

- Modify: `tka/cli.py` (subcommands `note`, `backlog`, `unbacklog`; `list --json`)
- Modify: `tka/report.py` (a note line under its ticket in the markdown list; a `list_data(...)` returning the structure below), `tka/rank.py` (`_excluded`: a `backlog` action excludes, and a ticket change does not undo it)
- Modify: `tka/updates.py:282` → `'No new comments on your tickets need you.'`
- Modify: `README.md` (the changes list) and the tests under `tests/`
- Test: `resources/residents/tka/tests/test_notes_backlog.py` (new); run `npm run test:tka`

**Interfaces (produced, consumed by T8):**

- `tka note <iid> <text...>` sets; `tka note <iid> --clear` clears. Text ≤ 2000 chars (longer: exit 2 with a message). Stored as a `user_actions` row `kind='note'`, `data={"text": ...}` via `store.set_action`.
- `tka backlog <iid>` / `tka unbacklog <iid>`: `kind='backlog'`, `data={"since": now_iso()}`; unbacklog clears it. `<iid>` accepts a ticket number or a list number like `1.1` (as `dismiss` does). Each prints one sentence.
- `tka list --json [--limit N] [--tier T]` prints:

```json
{"sections": [{"id": "picks", "title": "Top picks", "rows": [
  {"number": "1.1", "iid": 2368, "title": "...", "url": "https://...", "pool": "assigned", "type": "investigation",
   "size": "M", "why": ["weight 95; medium; assigned to you"], "note": "waiting for paratoo oom fixes" , "backlog": false}],
  "backlogged": [{"number": null, "iid": 2484, "title": "...", "url": "...", "pool": "...", "type": "...", "size": "...",
   "why": [], "note": null, "backlog": true}]}]}
```

  `sections` are exactly the sections the markdown list has, in order, with stable ids (slug of the title). `backlogged` holds that section's backlogged open tickets (would have qualified for it but for the backlog). `note` null when none.

- [ ] **Step 1: failing Python tests:** note set/clear/too long; backlog excludes from ranking and the next ticket moves up (two-ticket fixture); a ticket update after backlog keeps it excluded (unlike dismiss); unbacklog restores; `list --json` shape (keys, a note, a backlogged entry); markdown list shows `note: <text>` under the ticket; export includes notes (already via `user_actions`: assert); erase removes them; `highlights` empty text is the new sentence. Find the existing test helpers (`ls resources/residents/tka/tests`).
- [ ] **Step 2:** fail. **Step 3:** implement. **Step 4:** `npm run test:tka` passes; `npm run lint` (it runs `lint:residents`). Update `tests/unit/residents/` snapshot of the Scout prompt-vs-`--help` check if it lists subcommands (`subcommandsFromHelp`). **Step 5:** commit `feat(scout): tka keeps a note and a backlog flag per ticket, and lists as JSON`.

### Task 5: Start Apiary when I log in (item 8)

**Files:**

- Modify: `src/shared/settings/schema.ts` (`openAtLogin`, boolean, default false)
- Create: `src/main/app/loginItem.ts` (`applyLoginItem`, `autostartEntry`)
- Modify: `src/main/index.ts` or the settings-change wiring (find where a setting change is applied in main: `grep -rn "onChange\|settingsChanged" src/main/app | head`) to apply at startup and on change
- Modify: `src/renderer/features/settings/sections/GeneralSection.tsx` (a checkbox "Start Apiary when I log in"; disabled with "Only in an installed Apiary" when not packaged; the packaged flag must come from main, e.g. an existing `appInfo`/`isPackaged` in the renderer — find it, do not invent IPC if one exists)
- Modify: `docs/environment.md` only if a new userData file appears (none expected); `docs/packaging.md` (start at login, the Docker test)
- Create: `tests/remote/autostart/` Docker test bed (`Dockerfile`, `run.sh`), not run in CI
- Test: `tests/unit/loginItem.test.ts`, a settings component test for the checkbox, a settings schema test if the schema test enumerates keys

**Interfaces:**

```ts
export interface LoginItemDeps {
  platform: NodeJS.Platform
  packaged: boolean
  exePath: string            // process.env.APPIMAGE ?? process.execPath
  homeDir: string
  setLoginItemSettings: (s: { openAtLogin: boolean }) => void   // app.setLoginItemSettings
  writeText: (file: string, text: string) => void               // through main/fs
  removeFile: (file: string) => void                            // through main/fs, ignore missing
}
export function autostartEntry(exePath: string): string
export function applyLoginItem(openAtLogin: boolean, d: LoginItemDeps): void
```

  `autostartEntry`:

```ini
[Desktop Entry]
Type=Application
Name=Apiary
Comment=Browse and resume Claude Code sessions
Exec="<exePath>"
X-GNOME-Autostart-enabled=true
Terminal=false
```

  (quote the path per the Desktop Entry spec: escape `"`, `` ` ``, `$`, `\` inside it.) `applyLoginItem`: not packaged → nothing. `darwin`/`win32` → `setLoginItemSettings({ openAtLogin })`. `linux` → write `<home>/.config/autostart/apiary.desktop` when on, remove it when off. Use `XDG_CONFIG_HOME` when set instead of `<home>/.config`.

- [ ] **Step 1: failing unit tests** for each platform and on/off, the entry text, path escaping, XDG_CONFIG_HOME, not packaged.
- [ ] **Step 2:** fail. **Step 3:** implement; the file write goes through `main/fs` (`writeFileForProgram` or the helper `osScheduler.ts` uses for its plist; it is a file for another program, so not a `JsonStore`). Wire at startup and on change of `openAtLogin`. Add `openAtLogin` to `INSTANT_SETTINGS` if the General section saves instantly; otherwise through Save, matching neighbouring checkboxes.
- [ ] **Step 4: Docker test bed** `tests/remote/autostart/run.sh <path-to.deb>`: `docker build` an `ubuntu:26.04` image labelled `apiary-autostart-test` with `xvfb dex desktop-file-utils dbus-x11`, installs the `.deb`, creates user `tester`, writes a `settings.json` with `openAtLogin: true` into `/home/tester/.config/apiary/` before one start of `apiary --no-sandbox` under `xvfb-run` (timeout ~40 s, then kill), then asserts `/home/tester/.config/autostart/apiary.desktop` exists and passes `desktop-file-validate`, then runs `xvfb-run dex -a -e GNOME` and asserts an `apiary` process appears within 30 s; finally `docker rm -f`, `docker rmi`, `docker volume prune --filter label=apiary-autostart-test -f` and `docker builder prune --filter label=apiary-autostart-test -f`. Print PASS/FAIL. Do not run it (the lead runs it with a built `.deb`).
- [ ] **Step 5:** component test: the checkbox saves `openAtLogin`. UI scenario of General with the checkbox (on, and disabled with the reason). **Step 6:** pass, typecheck, lint; commit `feat(settings): start Apiary when I log in, as a login item on macOS and an XDG autostart entry on Linux`.

### Task 6: Buttons for "reply `…`" (item 7)

**Files:**

- Create: `src/shared/replyButtons.ts` (`replySuggestions(text: string): string[]`)
- Modify: `src/renderer/features/residents/ResidentConversation.tsx` (`Message`: buttons after an assistant message's text) and its popup wiring to send (the composer's send path `sendToResident` via the popup's existing send handler; pass a callback down like `onExample`)
- Modify: `src/renderer/styles/36-residents.css` (button row; tokens only)
- Test: `tests/unit/replyButtons.test.ts`, `tests/component/residentReplyButtons.test.tsx`, a UI scenario

**Interfaces:**

```ts
/** What a resident's message asks the person to reply with: each `reply \`X\`` (X one line, at most 60 characters), in order, without repeats. */
export function replySuggestions(text: string): string[]
const REPLY_RE = /\breply\s+(?:with\s+)?`([^`\n]{1,60})`/gi
```

- [ ] **Step 1: failing tests.** `replySuggestions('To approve it, reply`approve !1922`.')` → `['approve !1922']`; `'Reply`login`in this thread'` → `['login']`; two different ones in order; a repeat once; a 61-character one ignored; a fenced code block's text ignored (strip ``` blocks first); no match → `[]`. Component: the MR desk's real sentence shows a button `approve !1922`; pressing it calls `residentSend(id, 'approve !1922')` once (fake records it); buttons disable after one press and while the resident is `working`; a user message with that text shows no button; the message text itself is unchanged.
- [ ] **Step 2:** fail. **Step 3:** implement. Button: `.btn` small secondary style, `data-testid="resident-reply-button"`, label is X verbatim, `aria-label` "Reply <X>". **Step 4:** UI scenario: a message with one and with two buttons, Glass and original. **Step 5:** pass, typecheck, lint, commit `feat(residents): a button for each reply a resident's message suggests`.

### Task 7: Info icons on menu items and Regent's tabs (item 4)

**Files:**

- Modify: `src/main/residents/kindTypes.ts` (`ResidentKindQuickAction.description: string`), `src/shared/domain/residents.ts` (`ResidentQuickAction.description: string`), `src/main/residents/residentStatus.ts:86` (carry it), every built-in quick action (`kinds/mrDesk.ts`, `kinds/scout.ts`, `kinds.ts`), `src/shared/residentKindManifest.ts` (optional `description` on a manifest quick action, ≤ 200 chars, `''` when absent) and `kinds/manifestKind.ts`
- Modify: the IPC guard for `ResidentStatus` (find `isResidentStatus` or the contract guard) and `tests/component/fake/*` for residents
- Modify: `src/renderer/ui/contextMenuItem.ts` (`info?: string`), `src/renderer/ui/ContextMenu.tsx` (an ⓘ icon at the right of an item with `info`; hover or keyboard focus shows it in `ui/HoverCard`; `aria-description={info}`), `src/renderer/features/residents/residentMenu.ts` (each item's `info`: Show the update, Open chat, the kind's actions from `a.description`, Turn on/off, Reorder, Settings)
- Modify: `src/renderer/features/residents/proactive/PopupTabs.tsx` (each tab a `description`, an ⓘ after the label with a hover card), CSS in `36-residents.css`/`37-proactive.css`
- Test: `tests/component/residentBadge.test.tsx` (menu ⓘ and card text), `tests/component/proactiveTabs.test.tsx` (tab cards), UI scenarios; icon from `src/renderer/ui/` icons (`icons-from-ui`)

**Descriptions (verbatim):**

- Common: Show the update "Opens the chat at the message the resident flagged for you." · Open chat "Opens this resident's chat." · Turn off "Stops the resident until you turn it on again; nothing runs in the background." · Turn on "Starts the resident on its schedule." · Reorder residents "Drag the badges to change their order." · Settings… "Opens this resident's card in Settings."
- Scout: What's for me "Lists new comments on your tickets that need your reply; empty means none do." · Top picks "Shows the ten tickets Scout ranks as best to pick up next, and why." · Mark updates read "Clears Scout's highlighted comments, so the badge stops counting them." · Scout now "Runs a full Scout cycle now: syncs tickets, judges new ones and sorts new comments."
- MR desk: Show the desk "Shows every MR the desk watches, grouped by what each waits on." · Stats: last week "Counts last week's MRs: opened, reviewed, approved and merged." · Stats: last month "Counts last month's MRs: opened, reviewed, approved and merged." · Check my MRs now "Runs a desk cycle now: reads new comments, pipelines and approvals on your MRs." · Mark the backlog as seen "Marks every MR's current state as seen, so only later changes are reported."
- Erase actions (Settings only): "Deletes everything this resident keeps on this computer."
- Regent tabs: Chat "Talk to Regent." · Offers "Things Regent offers to do for you. Nothing happens until you choose." · Goals "What you asked Regent to watch for, and how far each has got." · Activity "What Regent did on its own, and what it held back."
- Any quick action Regent's kind has: write one sentence in the same style.

- [ ] **Step 1: failing tests:** menu items show an ⓘ with the description in a hover card on hover and on keyboard focus; an item without `info` has no icon; Regent's tab ⓘ shows its card; `ResidentStatus` guard accepts the new field; a manifest kind without description gets `''` and shows no icon.
- [ ] **Step 2:** fail. **Step 3:** implement (types make every built-in action need a description). **Step 4:** UI scenarios (menu with a card open; tabs with a card open; both themes, light and dark) and look at the screenshots. **Step 5:** pass, typecheck, lint, commit `feat(residents): an info icon on each badge menu item and Regent tab saying what it does`.

### Task 8: Scout's Tickets tab with notes, backlog and search (item 6, Apiary side)

**Files:**

- Modify: `src/main/residents/kindTypes.ts` (`ResidentKind.tickets?: ResidentTickets`), `kinds/scout.ts` (declare it)
- Create: `src/shared/domain/residentTickets.ts` (types and guard `isTicketList`), `src/main/residents/residentTickets.ts` (runs the argvs with `createExec` in the space with the resident's env, as `residentQuickAction.ts` does; parses with the guard)
- Modify: `src/main/residents/residentService.ts` (`tickets(id)`, `ticketAction(id, a)` delegating to the new module), `src/shared/ipc/contract.ts` (`residentTickets`, `residentTicketAction`), handler in `src/main/ipc/handlers/` (residents), `tests/component/fake/` residents, `tests/contract/clauses/` residents (`npm run new -- ipc residentTickets` scaffolds)
- Create: `src/renderer/state/residentTickets.ts` (keyed store or command pair), `src/renderer/features/residents/scout/TicketsTab.tsx` (+ small row/section components, each file < 400 lines)
- Modify: `src/renderer/features/residents/proactive/PopupTabs.tsx` → generalise: Regent keeps Chat/Offers/Goals/Activity; a kind whose status says it has tickets (`status.hasTickets: boolean`, carried in `residentStatus.ts`) gets Chat/Tickets with descriptions Chat "Talk to Scout." · Tickets "Scout's ranked tickets, with your own notes and backlog. Notes stay on this computer."
- Modify: CSS (`36-residents.css`), `src/main/residents/CLAUDE.md` (Scout section: tickets), `src/renderer/features/residents/CLAUDE.md`, Settings → Privacy's Scout data description (mention notes)
- Test: `tests/unit/residents/residentTickets.test.ts`, `tests/unit/residentTicketsGuard.test.ts`, `tests/component/scoutTickets.test.tsx`, contract clause, UI scenario

**Interfaces:**

```ts
export interface TicketRow { number: string | null; iid: number; title: string; url: string; pool: string; type: string; size: string; why: string[]; note: string | null; backlog: boolean }
export interface TicketSection { id: string; title: string; rows: TicketRow[]; backlogged: TicketRow[] }
export interface TicketList { sections: TicketSection[] }
export type TicketAction = { iid: number; kind: 'note'; text: string } | { iid: number; kind: 'clearNote' | 'backlog' | 'unbacklog' }
// ResidentTickets (kind side): listArgv: string[]; actionArgv(a: TicketAction): string[]
// Scout: listArgv ['{bin:tka}','list','--json','--limit','20','--tier','ready']
//        note → ['{bin:tka}','note',String(iid),text]  clearNote → ['{bin:tka}','note',String(iid),'--clear']
//        backlog → ['{bin:tka}','backlog',String(iid)]  unbacklog → ['{bin:tka}','unbacklog',String(iid)]
// IPC: residentTickets(residentId: string): Promise<TicketList | null>   (null: the kind has none, or tka has no list yet)
//      residentTicketAction(residentId: string, a: TicketAction): Promise<TicketList | null>
```

  Guards: `iid` positive integer ≤ 10^9; note text 1–2000 chars, no NUL; a kind without `tickets` refuses. The note goes as one argv element (execFile, no shell).

- [ ] **Step 1: failing unit tests:** guard accepts T4's JSON sample and refuses bad shapes; action argvs; a refused action for a kind without tickets; tka's non-zero exit becomes an error naming tka's stderr line.
- [ ] **Step 2: failing component tests (`scoutTickets.test.tsx`):** Scout's popup has tabs Chat | Tickets; Tickets lists sections and rows; search `2368` and `#2368` filter across all sections; search by note text finds a backlogged ticket even with its section's switch off (row tagged "Backlog"); "Show backlog" switch shows and hides backlogged rows, remembered per section; backlog button calls the action and the returned list shows the row gone and the next moved up; note: click pencil, type, Enter saves (action `note`), Escape cancels, empty saves as `clearNote`; an empty state when the list is null ("Scout has no ticket list yet. It makes one on its next cycle."); the MR desk's popup has no Tickets tab.
- [ ] **Step 3:** implement main, IPC, fake, clause; then the renderer. Section switch state in `state/uiState.ts` (a new key; follow its pattern). Search box uses existing input primitives; no `autoFocus` (`focusAskedFor` if the tab opening should focus it: it should not).
- [ ] **Step 4:** UI scenario: the tab with notes, a backlogged row shown, search active; Glass and original, light and dark; look at the screenshots.
- [ ] **Step 5:** pass, typecheck, lint, commit `feat(scout): a Tickets tab with your own notes, a backlog and search across every section`.

---

## Lead steps after the waves

1. After each task: review (spec + quality), run the Stop hook on its worktree (`echo '{"cwd":"<worktree>"}' | node .claude/hooks/definition-of-done.mjs`), trim comments (`trim-comments`), merge `--no-ff` into `r112/feedback`, run typecheck, lint, `npm test`, `npm run test:component` there.
2. Build the Linux `.deb` (CI's release workflow builds it; locally `npm run dist -- --linux deb` in Docker if available, else from a CI run's artifact) and run `tests/remote/autostart/run.sh`; confirm the container, image and volumes are gone.
3. `npm version 1.112.0 --no-git-tag-version`, the 1.112.0 changelog section, squash onto main as `feat: 1.112.0 — …`, then the release steps (CI, `release -- --check`, `release.mjs --yes`).
