# Ubuntu feedback batch (1.112.0)

Eight items the maintainer raised from the work Ubuntu machine on 2026-12-15. Ships as one release.

## Decisions already made

- Repeating checks: Regent creates routines; Apiary keeps running through start-at-login. No OS
  timer that starts a closed Apiary.
- Scout's editable ticket list is a **Tickets** tab in Scout's popup, not controls inside a chat
  message.
- Started at login, Apiary opens its window normally.
- All eight ship together as 1.112.0, after the Docker test passes.

## 1. Linux wording in Accounts

`AccountsSection.tsx` labels the main account "This Mac's Claude login" on every OS. It uses
`thisComputerName()` (`state/settingsStore.ts`), which gives "This computer" on Linux:
"This computer's Claude login · ‹email›" on Linux, unchanged on macOS. Component test with
`asLinux()`.

## 2. Session matches only for a lookup

Cause: `LOOKUP_RE` (`main/residents/instantMatches.ts`) matches a lookup word anywhere in the
message. The maintainer's long instruction ("…use release page to find these issues…") counted as
a lookup, and topic and text hits are not filtered, so three unrelated sessions were shown.

Rule: a message is a lookup only when it is short (at most 12 words) and its first words ask for a
session ("open", "find the session", "bring up", "show me the session", "pull up", "where did we",
"where was", "which session", "look for"). A message naming a ref still gets `ref` hits. Unit test:
the maintainer's real message gives `none`; the three popup examples still give `lookup` or `refs`.

## 3. Repeating checks: Regent creates routines

Cause: routines (`Routine` in `shared/domain/proactive.ts`, weekdays and a local time, run by
`routineDue.ts`) already repeat, but only Settings → Proactive → Routines creates them. Regent had
only `remind_me_at` (one shot, at most 7 days) and told the user it had to chain reminders.

- A new MCP tool `set_routine` (capability as `remind_me_at`): `{ name, days: 0–6[], time: "HH:MM",
  instructions, allowsInvestigate?: boolean, id?: string }`. Without `id` it adds a routine, with an
  `id` it replaces that one (built-ins cannot be replaced). It is the person's own request, so it is
  not gated as an offer, but it is refused in a proactive turn (a routine is made only when asked).
  Saved through the same path as the Routines editor, so Settings shows it at once.
- `list_routines` returns the routines (id, name, days, time, enabled), so Regent can edit one.
- Regent's prompt: for anything that repeats, use `set_routine`; `remind_me_at` is for one check
  back. The `remind_me_at` description says the same.
- Routines run while Apiary runs; item 8 keeps it running. A routine missed while Apiary was closed
  is already reported as `missedRoutine`.

Tests: tool parse (bad days, bad time, unknown key, a built-in id), add and replace through the
proactive store, refused in a proactive turn; a contract clause if a channel changes.

## 4. Info icons on menu items and Regent's tabs

- `ResidentQuickAction` gains `description: string` (one sentence, what it does and what you get
  back). Every built-in quick action gets one; a manifest kind's prompt action may give one
  (optional in the manifest, empty when absent: then no icon). The renderer's common actions (Open
  chat, Settings, Pause/Resume, Show the update) get theirs in `residentMenu.ts`.
- The badge menu shows an ⓘ at the right of each item that has a description. Hover or keyboard
  focus on the item shows the description in a hover card (`ui/HoverCard`); the menu item's
  `aria-description` carries it too.
- Regent's tabs (`PopupTabs.tsx`): each tab has a description (Chat: talk to Regent. Offers: things
  Regent offers to do; nothing happens until you choose. Goals: what you asked Regent to watch for
  and how far each has got. Activity: what Regent did on its own, and what it held back). An ⓘ after
  the tab label shows it on hover.
- Scout's "What's for me" output when empty: "No new comments on your tickets need you." instead of
  "Nothing waiting for you." (`tka highlights`).

UI scenarios: the menu with icons and a hover card open, the tab bar with a card open, in Glass and
original, light and dark.

## 5. A streaming answer stays below what was sent during it

Cause (read from the MR desk's history on the work machine): a cycle turn began at 11:35:15 and its
answer started streaming; the person's question went in at 11:35:55, mid-turn. Claude answered both
in that one message. The renderer's `upsertMessage` updates a streamed message in place, so the
answer kept growing *above* the question and the question looked unanswered. Main saves the
finished answer last, so a reopened popup was right. The answer also carried the turn's start time.

- `upsertMessage` (`state/residentChat.ts`): an update to a message that is streaming, or that just
  finished streaming, moves it after every message that is not streaming, which is the order main
  saves.
- Main stamps a turn's message with the time of its last text when it ends (`endTurn`), so the
  time shown is when the answer was written.

Unit test of `upsertMessage` with the real sequence (cycle prompt, streaming answer, mid-turn
question, finished answer); a component test that the question shows above the answer.

## 6. Scout: notes, backlog and search in a Tickets tab

### Data (tka, local only)

Two new `user_actions` kinds in tka's store; no schema change, and they never reach GitLab:

- `note`: `{ text }`, up to 2000 characters. `tka note <iid> <text…>` sets it, `tka note <iid>
  --clear` removes it.
- `backlog`: `{ since }`. `tka backlog <iid>` / `tka unbacklog <iid>`.

`rank.py` leaves a backlogged ticket out of every section's ranking, as it does a dismissed one, so
the next ticket takes its place. Unlike dismiss, a change to the ticket does not bring it back.

`tka list --json` prints the sections as data: for each section its title and rows (list number,
iid, title, pool, type, size, weight, why lines, url, `note`, `backlog`), plus a `backlogged` array
per section holding its backlogged tickets. The markdown `list` is unchanged apart from showing a
note under its ticket. Export, erase, prune and retention already cover `user_actions`; a note on a
closed ticket goes with it. Python tests for each command and for the ranking.

### Apiary side

- A kind may declare `tickets` (Scout only): the argv for the list (`{bin:tka} list --json --limit
  20 --tier ready`) and for the writes (note, clear note, backlog, unbacklog). Main runs them
  (`createExec`, as quick-action commands) and validates the JSON with a guard in shared.
- IPC: `residentTickets(residentId)` returns the sections; `residentTicketAction(residentId,
  { iid, kind: 'note' | 'clearNote' | 'backlog' | 'unbacklog', text? })` runs one write and
  returns the new sections. The iid is a positive integer and the note goes as one argv element
  (never a shell). Contract clauses and the fake.
- The renderer: Scout's popup gets a tab bar (Chat | Tickets), sharing `PopupTabs`.
  - A search box at the top filters every section by ticket number (`2368` or `#2368`), title and
    note text, backlogged tickets included. Search shows matching backlogged tickets even when
    their section's switch is off, marked "Backlog".
  - Each section: its title, a count, and a "Show backlog" switch (off by default, remembered per
    section in `uiState`). On, its backlogged tickets list after its rows, dimmed, with a
    "Backlog" tag.
  - Each row: list number, `#iid` link, title, tags (pool, type, size), the why line, and two
    controls: a note button (pencil; a note shows as one line under the title, click to edit in
    place, Enter or blur saves, Escape cancels, empty saves as clear) and a backlog toggle
    (archive icon; "Move to backlog" / "Back to the list").
  - The list loads when the tab opens and after each write; a refresh button re-reads it. While
    tka has no list yet (no sync), the tab says so.
- Privacy: no new outgoing data; notes are covered by tka's export and erase. Settings → Privacy's
  description of Scout's data mentions notes.

Component tests: search across sections finds a backlogged ticket by number and by note; the switch
shows and hides backlogged tickets; backlog moves a row out and the next one up; note edit, save,
cancel, clear. A UI scenario for the tab with notes, backlog shown, and a search active.

## 7. Buttons for "reply `…`"

In a resident's assistant message, the pattern `reply \`X\`` (case-insensitive, X a single line of
at most 60 characters) renders X as a button after the message text. Pressing it sends X to that
resident as if typed (the composer's send path), so `approve !1922` still goes through `approve_mr`
and every check behind it. A message's buttons are disabled after one is pressed, and while the
resident is answering. The text stays in the message as written. Component test: the button
appears for the MR desk's real sentence and sends `approve !1922`; nothing appears in user messages.

## 8. Start Apiary when I log in

A setting `openAtLogin` (boolean, default false) in Settings → General: "Start Apiary when I log
in". Main applies it whenever it changes and once at startup (so a reinstall that moved the app
keeps it right):

- macOS: `app.setLoginItemSettings({ openAtLogin })`.
- Linux: writes or removes `~/.config/autostart/apiary.desktop` (XDG autostart, which GNOME on
  Ubuntu runs at login): `Type=Application`, `Name=Apiary`, `Exec=` the running executable (the
  AppImage's `APPIMAGE` path when set, else `process.execPath`), `X-GNOME-Autostart-enabled=true`.
  Written through `main/fs`.
- Windows: `app.setLoginItemSettings` as on macOS.
- Dev and e2e builds (not packaged) never write a login item; the setting shows "Only in an
  installed Apiary".

The window opens normally. Unit tests for the desktop entry text and the apply logic with a fake
fs. **Docker test** (`tests/remote/` style harness, run by hand, not in CI): `ubuntu:26.04`,
install the built `.deb`, turn the setting on through a settings file and one start, check the
entry with `desktop-file-validate`, run autostart as a session does (`dex -a` under Xvfb), assert an
Apiary process started; then remove the container, its image and volumes (labelled; never a
blanket prune). Documented in `docs/packaging.md`.

## Out of scope

- An OS timer that starts a closed Apiary for a routine.
- Notes or backlog for the MR desk's list.
- Syncing Scout notes between machines.
