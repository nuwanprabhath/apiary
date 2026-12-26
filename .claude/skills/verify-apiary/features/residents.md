# Resident agents (Regent, MR Desk, Scout)

Long-running Claude agents that live in the status bar's bottom-right corner, each with a badge
(`resident-badge-<id>`), a popup chat (`resident-popup`) and a right-click menu of quick actions.
Regent finds sessions (and takes instructions over Slack, see [slack.md](slack.md)); MR Desk watches
the user's GitLab merge requests through the bundled `mra`; Scout watches their GitLab tickets through
the bundled `tka` (kinds in `src/main/residents/kinds.ts`, ids `regent`, `mr-desk`, `scout`, then
`<kind>-2`).

## Sub-features

- Badge states are `data-state` on the badge (`asleep`, `idle`, `working`) plus `data-needs` and
  `data-pending`. Working shows the activity in the `.resident-activity` pill and the aria-label.
  An unread reply is `resident-unread`; `resident-count` is how many things need you (attention
  or permission requests), and replaces the unread dot. MR Desk's honey pot shows unpublished
  drafts as `resident-pending` at the orb's foot.
- Hover or focus a badge for its card, `resident-hover-<id>`, with rows `resident-hover-now`,
  `-needs`, `-to-finish` (MR Desk's drafts), `-checks`, `-digest`, `-setup`.
- In privacy mode (on by default) the digest and the scheduled cycle wait for a grant in Settings
  → Privacy ([privacy.md](privacy.md)). The card then shows `resident-digest-paused-<id>` ("Digest
  paused: needs your OK", with `resident-digest-paused-open-<id>` opening Privacy) and the cycle line
  "Paused: needs your OK in Settings → Privacy"; "Check now" still runs. Seed
  `gdprStrictMode: false` to see the digest run.
- Popup: ask in the textbox; Regent answers with session chips (`resident-session-chip`) that open
  the session, and instant matches under your message (`resident-hit`). Permission prompts
  (`resident-permission-allow`/`-deny`); stop, restart (asks while working), clear, close and resize
  (`resident-popup-stop`, `-restart`, `-close`, `-resize-*`; Clear has no test id, it is the button
  named "Clear history"). Up and Down in the box (`popup.getByRole('textbox')`, aria-label
  `Ask <name>`) go back through what was sent to it, as a session's box does; past the newest the
  draft returns (`useSentHistory`). Every message has its time (`message-time`): above yours and
  above a quick action's chip (`resident-action`), on the first line of a reply. A message from Slack is labelled
  `resident-via`; a note from Apiary is a `resident-note` chip.
- With Claude not found, a resident's popup shows `resident-setup` "Claude was not found." and "Set it up"
  (`resident-setup-open`), which opens Claude's page.
- An MR Desk with no project shows `resident-setup` (with `resident-setup-open`) as a banner in its
  popup, and a "Setup" row in its card.
- The badge's right-click menu, `resident-menu`: "Open chat" (`context-menu-open`), the kind's quick
  actions (`context-menu-action-<actionId>`), "Turn off" or "Turn on" (`context-menu-toggle`),
  "Reorder residents" with two or more (`context-menu-reorder`), "Settings…" (`context-menu-settings`)
  (`residentMenu.ts`). An action that asks first (`confirm`, such as "Erase stored data") is only on
  the Settings card, never in the menu. An action declares `opensPopup`; MR Desk's "Check my MRs now"
  runs without opening the popup, the badge shows it working. MR Desk's own-MR alerts are its cycle raising attention (`resident-count`).
- Cmd/Ctrl+F with focus in the popup (the conversation, `resident-conversation`, or its box) opens
  the find bar in a row of its own (`find-bar`, `find-input`, `find-count`, Escape closes); it finds
  only what is drawn, since the whole conversation is.
- A markdown table in an answer wraps its cells within the bubble (`table.scrollWidth` ≤
  `clientWidth`); only a word wider than its column scrolls.
- Settings: Residents section (`residents-section`), saved at once; add one with
  `resident-add-<kind>`, each then a `resident-card-<id>` (options `resident-option-<id>-<key>`).
  A card's confirm actions (a quick action with `confirm`) are buttons, `resident-action-<id>-<actionId>`:
  today only Scout's and MR Desk's "Erase stored data" (`-erase-data`), which opens
  `resident-confirm-dialog` (`resident-confirm-ok` / `-cancel`). MR Desk's "Mark the backlog as seen"
  has no confirm: it is a badge-menu item (`context-menu-action-baseline`) that opens the popup.
  The card also has `resident-open-<id>`, `resident-clear-<id>` and `resident-redigest-<id>`.
- "Show the update" (`context-menu-show-update`, first in `resident-menu`, the update's first line in
  `.context-menu-detail`): a resident's update ("New update", set by a turn of its own) opens the chat
  scrolled to that message, highlighted for 2 s (`.resident-msg[data-highlighted="true"]`); Scout's
  pending comments run "What's for me". A click on the pill's update words does the same.
- Scout's and MR Desk's chats link `#N`, `!N` and `group/project#N` to the resident's GitLab project
  option (`a.ref-link`, with its copy button `ref-copy`): [references.md](references.md).
- Scout (`src/main/residents/kinds/scout.ts`): a compass (`.resident-orb[data-glyph="compass"]`),
  off when added, needs a GitLab project and a local clone (its hover card's `resident-hover-setup`
  says "Set the GitLab project in Settings" until then). Options include "Tickets judged per cycle" and "Pause
  judging at weekly usage". Menu: "What's for me" (`for-you`) and "Top picks" (`picks`) open the
  popup, "Mark updates read" (`seen-all`) and "Scout now" (`check-now`) do not. While a long step
  runs, the pill shows `resident-progress-count` ("128/412 · 7 min left") and
  `resident-progress-bar`, and the card's Now row says it in words.
- Scout's popup has tabs Chat and Tickets (`proactive-tab-chat`, `proactive-tab-tickets`; Regent's are
  Chat, Offers, Goals, Activity). One info button at the end of the tabs,
  `proactive-tab-info`, tells what the front tab is for (hover, focus or click: `proactive-tab-info-<id>`);
  each menu item has its own (`menu-info-card`). Each popup remembers its
  own last tab, per window and in memory only (a restart opens Chat). The popup's size is shared by
  every window (localStorage `apiary.residentPopupSize`); where it sits stays each window's own.
- Tickets (`tickets-tab`, `src/renderer/features/residents/scout/TicketsTab.tsx`) runs the bundled
  `tka list --json` in Scout's space (`TKA_STATE_DIR=<userData>/residents/<id>/tka/state`, the
  `tka.db` there). Sections `ticket-section-<id>` (`picks`, `data-loss`, `clarify`, `dropped`,
  `stale-others`, `check-first`, `probably-fixed`) with `ticket-section-count-<id>`; rows
  `ticket-<iid>` (`data-backlog`) with `ticket-link-<iid>`, a note (`ticket-note-edit-<iid>`,
  `ticket-note-input`, shown as `ticket-note-<iid>`; Enter or blur saves, Escape cancels, empty
  removes) and `ticket-backlog-<iid>` (the row leaves the list). One
  "Backlog N", `tickets-backlog-toggle` (`aria-pressed`), shows them in every section; a click on the
  title (`ticket-title-<iid>`) opens the reasons and note. `tickets-search` finds by `#iid`, title or note
  across every section, backlogged ones included; Escape clears it. `tickets-refresh` reads again;
  `tickets-empty` when tka has no sections. Notes and backlog stay on the machine.
- A section heading, `ticket-section-toggle-<id>` (`aria-expanded`), folds and unfolds it. Each fold
  is remembered across restarts in localStorage `apiary.ticketSectionCollapsed`
  (`{"<residentId>:<sectionId>":"on"}`; the backlog button in `apiary.ticketBacklogShown`). While a
  search is typed a folded section shows its matches, with `aria-expanded` still `false`; a section
  with no match is hidden.
- The newest finished answer's suggested replies (code spans after "say", "reply", "type" or
  "send", and list items under such a line) are toggle chips, `resident-reply-chip` in `reply-picker`
  (`aria-pressed`): a press puts the line in the message box, a second takes it out, and nothing is
  sent until the person sends. More than 8 are grouped (`reply-group`, Select all / Clear); 21 or more
  get a filter box. A resident whose kind approves MRs (MR Desk) also gets `resident-reply-button`s
  (aria-label "Reply approve !N" or "Reply publish !N") for each MR its answer calls okay to approve, or
  whose review notes it says are not posted; a press sends at once and disables it. An image
  pasted into the popup shows as its picture under your words (`resident-msg-images`) and opens large
  on a click.
- Reorder: "Reorder residents" in the badge menu or the status bar's menu
  (`context-menu-reorder-residents`) puts the badges in a filled group, `resident-reorder`, with
  `resident-reorder-done`; badges get `data-reordering="true"` (and `data-drop` while dragged over).
  Drag onto a half of another, or focus one and press Left/Right; Escape, a click outside or Done ends
  it. Each move is saved at once as the order of the `residents` array in `settings.json`.
- A resident killed from outside (memory) restarts 3 s later on its own session with a
  `resident-note`; after 3 kills in 30 minutes it stays stopped and its attention (`resident-count`,
  `resident-hover-needs`) says why (`src/main/residents/residentRecovery.ts`). Needs a real kill:
  unit and integration tests only.
- Residents read another agent's sessions only after its Privacy consent (`helpersReadAntigravity`,
  `helpersReadCodex`, `helpersReadOpenCode`); until then a list ends "N Antigravity sessions are not shown to you…". Regent then takes a `provider` when it
  finds or starts a session; what it starts by itself is always Claude.

## How to get to it (user POV)

Settings → Residents → Add Regent / Add MR Desk / Add Scout. Its badge appears in the status bar at once, asleep
until turned on (a badge shows for every configured resident, on or off). Click it for the popup;
right-click for the menu.

## Driving it with launchApiary

The resident's `claude` is the stand-in `tests/fixtures/fake-claude-resident.mjs`, wrapped in an
executable `claude` script passed as `claudeBin`, with the resident enabled in `settings.residents`.
See the "regent popup over MCP" test in `drives/features.verify.ts`. Proof: the popup's chip names
the session matching what was asked. `drives/features-1-89.verify.ts` adds both kinds from Settings,
reads the menu, opens MR Desk's setup banner and reads the message times.
`drives/features-1-104.verify.ts` adds Scout and reads its badge, setup row and menu, opens and
cancels "Erase stored data", reorders the residents with the arrow key (proof: the badge order and
`residents` in `settings.json`), and recalls two sent messages with Up and Down.
`drives/features-1-113.verify.ts` seeds a Scout `tka.db` with tka's own test helpers (python3 with
`PYTHONPATH=resources/residents/tka`), opens Tickets, folds Top picks, relaunches and finds it still
folded, then searches into the folded section (proof: `aria-expanded`, the rows, the localStorage
key).

## Gotchas

- MR Desk and Scout against real GitLab need a real `glab` and the network: unreachable here
  (Scout's cycle, judging, highlights and progress need them too; their states are in
  `tests/component/residentBadge.test.tsx` and `tests/unit/residents/`).
  `residents.spec.ts` drives MR Desk, its count and its cycle with a `glab` it writes itself and python3; the
  `resident-pending` drafts are in component tests only (`residentBadge.test.tsx`).
- e2e specs this mirrors: `residents.spec.ts`, `regent.spec.ts`. The Tickets tab has no e2e spec:
  `tests/component/scoutTickets.test.tsx` and `tests/component/ui/scoutTickets.ui.test.tsx`.
- Tickets always runs the bundled `tka` (no stand-in), so a drive writes the `tka.db` itself after
  launch (Scout with `project` and `repoPath` options, so `prepare` writes `tka/config.json`) and
  presses `tickets-refresh`. `userDataFiles` cannot do it: it writes no parent folders.
- To make the Regent answer with chosen markdown (a table, a code block), wrap
  `tests/fixtures/fake-claude-resident.mjs` with `FAKE_RESIDENT_SCENARIOS` naming a file whose
  scenario's `text` step is the answer (`features-1-91` does).
