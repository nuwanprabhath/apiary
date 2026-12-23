# src/renderer/features/residents

Read with root CLAUDE.md and [`src/main/residents/CLAUDE.md`](../../../main/residents/CLAUDE.md).

- **What lives here.** The bee in the status bar (`ResidentBadge.tsx`: `ResidentBadges`, mounted by
  `features/statusBar/StatusBar.tsx` after the spacer, left of the plugin items) and its chat popup
  (`ResidentPopup.tsx`, mounted once per window by `ResidentsRoot` in `app/windowRegions.tsx`).
  The conversation is `ResidentConversation.tsx`, the message box `ResidentComposer.tsx` (Up and
  Down recall what was sent, on the main composer's `useSentHistory`), the
  popup's rect and drags `usePopupRect.ts`. Styles: `styles/36-residents.css`.
- **Data.** Statuses from `state/residentsStore.ts`, the chat from `state/residentChat.ts`, which
  popup is open (and a question handed over) from `state/residentPopup.ts`. The rect, the draft and
  the last-seen message (the unread dot) are `uiState.ts` entries. No IPC here.
- **The looks are CSS on `data-state`** (asleep, idle, working). The badge is quiet: a face
  (`ResidentOrb`, the glyph on a flat dark disc) and, when there is something to say, plain words; no
  fill, border, ring or glow, and `--hover` under the pointer. Only the glyph moves. A new animation
  needs a `:root[data-motion="reduced"]` still frame.
- **The appearance is data, never the kind id.** `ResidentOrb` picks the glyph from
  `appearance.glyph` (`RESIDENT_GLYPHS`: `BeeIcon`, `HoneypotIcon`, `CompassIcon`), and sets `data-palette`,
  `data-animation` and `data-phase` (the status's `phase`, for a glyph that moves differently per kind of
  work); the palette map in `36-residents.css` turns `data-palette` into `--resident-tint`, the colour
  of the progress line. A new palette is one rule there; a new glyph one entry in `RESIDENT_GLYPHS`.
- **Needs you** (`attention` or `permissions`): `data-needs` on the badge opens it to say the summary
  unless it is working, and `.resident-count`, amber on the face, replaces the unread dot. The popup
  opening calls `markResidentSeen`; permission cards (`ResidentRequests.tsx`) leave only when answered.
- **To finish** (`pending`: the MR desk's unpublished drafts, Scout's comments for you): `data-pending` opens
  the badge to say it when nothing else does, with a muted count at the face's foot. It stays until
  main's check finds it done.
- **Always say what it is doing.** Working, the pill shows `activity` ("Working…" if main ever
  sent none) and the popup's last row is `WorkingLine` (`BusyGlyph` plus the activity), apart
  from any streaming answer, so a cycle or a long shell command shows too. Hover, or keyboard
  focus, opens `ResidentHoverCard` on `useHoverCard`: name, blurb, then Now, Needs you, Checks,
  Digest and Setup (`residentCard.ts`, pure).
- **Progress.** Working with `progress` (Scout reading tickets), the pill says the step's words,
  then the count and time left (`progressCount`, kept whole beside the words with room of its own),
  and a fill line runs along its foot; the hover card's Now line says it in words.
- **Reorder residents** (the bar's right-click menu, `useResidentBarMenuItems`, or a badge's, once
  there are two): `state/residentReorder.ts` turns the badges into one filled group with Done. A badge
  drags (native drag and drop, like the pinned sessions) onto another's left or right half, or
  moves with the arrow keys, and `moveResident` saves the `residents` setting at once; main lists
  the statuses in that order. A click does not open the chat then; Escape, a press outside or Done
  ends it.
- **Right-click** (and the context-menu key, Shift+F10): `residentMenu.ts`, on the shared
  `ContextMenu`. With an update (`residentUpdate`: attention with words, or a `pending` whose kind
  names a `showAction`) the first item is "Show the update", its first line (≤ 80) as the item's
  `detail`; a click on the pill's words does the same. Attention opens the popup at the message
  (`showResidentMessage`: scrolled to, highlighted 2 s with `resident-card-flash`, an outline when
  still); pending runs the action. "Settings…" goes through `revealResidentCard` (`state/residentSettings.ts`), which
  the Settings card takes once to scroll itself into view and flash.
- **Only the X closes the popup.** It is a `FloatingPanel` (`ui/`), not a `Modal`: no Escape, no
  outside click, no focus trap.
- **Sessions open through `useOpenSession`** (`features/workspace`), the path a resident's own
  `open_session` takes, for the chips (`MarkdownText`'s `chips` option turns
  `SESSION_LINK_PREFIX` links into buttons) and the instant-match cards.
- **Regent's tabs** (`proactive/`): `PopupTabs` puts Chat, Offers, Goals and Activity above Regent's
  popup body (any other kind gets the chat alone; the chat stays mounted, hidden, behind the others).
  They are of the session tabs' family: the header and the tab row are the tray (`--resident-tray`), the
  tab in front is the page (`--resident-sheet`). One info button (`TabInfo`) ends the row and explains the
  tab in front; a row too narrow for its tabs scrolls with that one in view. Offers, goals and activity are
  rows on the page: title, one muted meta line, body, actions. `data-waiting` puts an amber dot in the
  margin of one that needs an answer.
  The selected tab is a `createLocalStore` keyed by resident id, so Regent's choice never resets Scout's.
  Reply buttons show only on the newest assistant message, so an old "reply `approve !1922`" is not
  clickable again after a reopen. Data is `state/proactiveStore.ts` (`useProactive`,
  `openOfferCount`), answers go through `state/proactiveCommands.ts`; an answer's refusal text shows
  on the card. The badge shows the open-offer count (`.resident-offers`) and `data-importance` of the
  most important one, amber (`--warning`) unless that is minor (`--muted`). Styles: `styles/37-proactive.css`.
  Activity also lists the newest messages Regent sent to sessions and what became of each (`SentMessages.tsx`, from
  `ProactiveState.messages`, which main fills whether or not proactive mode is on).
- **Scout's Tickets tab** (`scout/`): a status with `hasTickets` gets Chat | Tickets from the same
  `PopupTabs` (which picks the tab set from the status, never from a kind other than Regent's). `TicketsTab`
  loads through `state/residentTickets.ts` (returned policy, errors inline), re-reads on its refresh button
  and replaces the list with each action's answer; only the newest answer is applied. Search matches the
  number (with or without `#`), title or note across every section, backlogged tickets included. The
  toolbar's Backlog toggle shows them in every section and is remembered per resident in `uiState`
  (`readTicketBacklogShown`). A row is `#iid` (opened with `openReferenceLink`) in a column of its own and
  the title on one line, never tka's list number (tka resolves `2.1` from its last markdown listing, so it
  could name another ticket in the chat); then its facts (`ticketFacts`, "Backlog" first) and reasons as
  one cut line, with the archive button always there and the note pencil on hover or focus, in room kept
  for it. The title opens the row: whole title, a reason a line, whole note. A note edits in place
  (`focusAskedFor`): Enter or blur saves, Escape cancels, empty clears. The search box never takes focus.
  Styles: `.ticket-*` in `styles/36-residents.css`.
- **Tests.** `tests/component/scoutTickets.test.tsx`, `tests/component/ui/scoutTickets.ui.test.tsx`, `tests/component/proactiveTabs.test.tsx`, `tests/component/ui/proactiveTabs.ui.test.tsx`, `tests/component/residentBadge.test.tsx`, `tests/component/residentReorder.test.tsx`, `tests/component/residentPopup.test.tsx`,
  `tests/component/residentHoverCard.test.tsx`, and the UI scenarios in
  `tests/component/ui/residents.ui.test.tsx` and `tests/component/ui/residentStatus.ui.test.tsx`.
