# Changelog

All notable changes to Apiary are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [2.2.6] - 2027-01-01

### Fixed

- In a narrow pane, the time of a reply now stands above its text. Beside it, a time with its year (any message from
  last year) left so little room that words broke in the middle.
- A new Antigravity, Codex or OpenCode terminal gets its Chat button and its title a few seconds into its first answer.
  Both used to wait until that answer was finished, however long it took.

## [2.2.5] - 2026-12-31

### Security

- Updated js-yaml, which Apiary uses to read update files and OpenCode's settings, and ws, which only its tests use.
  This fixes one advisory against js-yaml and four against ws.

## [2.2.4] - 2026-12-31

### Fixed

- While you were on holiday, Apiary could say in Slack that Regent "has not finished a turn for 6 hours" and may be
  stuck, when nothing had come in for it to do. It now counts only the time Regent has work it has not finished.

## [2.2.3] - 2026-12-30

### Fixed

- On Linux, a terminal could lose the last lines its program printed when that program ended while the
  computer was busy. They are now always shown. Signing in from Slack could likewise fail without saying why.

## [2.2.2] - 2026-12-30

### Changed

- Updated DOMPurify to 3.5.2, and the tools Apiary is built, checked and released with.

### Security

- Apiary's installers are built with tar 8 and node-gyp 13. This fixes 34 advisories against tar 7, and one
  against minimatch, in the build tools; none of that code is in the app itself.

## [2.2.1] - 2026-12-30

### Fixed

- With two Slack tasks open, a request from Regent for your OK could go to the thread of the newer one
  while you were waiting in the other, where your "allow" then did nothing. It now goes to the thread you last
  wrote in. A message you send while Regent is busy with something else no longer takes that answer into its own thread.

## [2.2.0] - 2026-12-30

### Added

- Regent can send a message to someone else for you, now or at a set time: answer "send that to Tom on
  4 January at 9 am" and it goes out in your name through Claude Code's Slack plugin or connector. Slack holds a
  scheduled message, so it goes out with Apiary closed; change or cancel it in Slack under Drafts & sent.
- When Regent needs your OK for such a message, the card shows who it is for, the time in your own time
  zone and the text, instead of the tool's name.

### Security

- Regent can send a Slack message in your name only in a turn your own message started, never because of
  something it read in a session.

## [2.1.5] - 2026-12-30

### Fixed

- Regent can look up a GitLab project by name and read a project's own details. Both were refused, so it
  could not check a project it had only heard of. A runner token or a mirror's address in the answer is hidden.

## [2.1.4] - 2026-12-27

### Changed

- The usage meters in the status bar are smaller, and with two agents they stand one under the other, with
  the same limits in line: `5h 12% 11:40 am`, `7d 42% wed`. A limit that is nearly used up colours its own
  percent, no longer the whole height of the bar.
- The taller the bar, the more they say. The compact bar has one line, with each agent's next reset, or
  that of a limit that is nearly used up.
  Comfortable stacks them, with every reset. Tall adds the time to a reset that is days away, and the
  tallest adds the account or agent. Antigravity's 5-hour limit now shows beside its weekly one.
- The refresh button at the end of the meters now refreshes every agent's usage, not only Claude's.

## [2.1.3] - 2026-12-27

### Fixed

- A model, effort or permission mode that Antigravity or OpenCode refuses in a running chat is no longer
  kept and tried again each time the chat opens. The chat says that it was refused, and goes on with the
  one it had.
- Giving an agent another program path in Settings no longer leaves what was found at the old one, such
  as "not found" or "too old", when the new one could not be checked.
- An Antigravity error in words Apiary does not know is shown as a failure also when its warning sign is
  sent as an emoji.
- OpenCode at a path of your own is recognised as running when node or bun starts it.

## [2.1.2] - 2026-12-27

### Fixed

- Antigravity chats: choosing Auto while it is replying now stops the questions about reading files,
  those already on screen included. It still asks about edits and commands until that reply ends.
- Antigravity finishes a reply in the mode it started with. The chat now says so when you choose
  another mode, and that Stop ends the reply at once: after a change from Auto to Manual it could go
  on acting without asking.

## [2.1.1] - 2026-12-27

### Fixed

- Antigravity's terminal is drawn as it should be: its logo was torn apart, and what you typed lost
  letters or showed them in the wrong place. Any program that draws its own screen could be affected.

## [2.1.0] - 2026-12-27

### Added

- Codex (preview): switch it on in Settings to use OpenAI's Codex next to Claude and Antigravity, in a
  chat or in a terminal, and move a conversation between the two. Permission cards, models, efforts,
  import, scheduled messages and "Continue in" work, its usage limits are in the status bar, and Auto
  continue works in its chats. It was built from Codex's documentation and has not been tried with the
  real program yet.
- OpenCode (preview): switch it on in Settings to use it like the other agents, in a chat or in a
  terminal. It was built from OpenCode's documentation and has not been tried with the real program yet.
- Agents that are a preview say so wherever you can choose one.
- With three or more agents in use, the status bar shows the focused session's usage and any warning,
  with the rest behind one button.
- A chat says when its agent will try again by itself, and why.
- Each agent has its own page in Settings, with its own choices and a default permission mode for its
  chats. All agents holds what applies to each agent with no choice of its own.
- An agent can be left out of the start menus. It then has no place in any "+" menu, the new worktree
  dialog or the File menu; its sessions stay.
- File > New Session in Folder lets you choose the agent when more than one can start.
- With nothing imported, the sidebar shows the agents and sessions on this computer, with a button to
  import them.
- When Claude or another agent that is on was not found, the empty sidebar offers "Set it up" beside it.
- An agent's own choice of chat or terminal, and of auto continue, applies to its sessions.
- A filter box in the model picker when an agent has more than 12 models.
- Claude's usage meter shows the weekly limit of a single model.
- A Claude chat stopped by a usage limit says when the limit resets, where Claude Code reports it.
- The diagnostic log says when Apiary was started from one of its own added Claude accounts and is using
  it as the main one.

### Changed

- Claude's usage is now asked of Claude Code itself. Apiary no longer reads Claude Code's sign-in token
  and no longer asks about it at first start. In privacy mode, allow the meter in Settings → Privacy; an
  earlier Allow is kept.
- The usage meter needs Claude Code 2.1.358 or later and says so to an older one, refreshes at most once
  a minute, and appears once Claude is found on this computer.
- A weekly limit for a single model is shown but no longer pauses residents or schedules.
- Claude accounts and the usage meter are on Claude's page in Settings. Privacy says what each agent
  sends, and that the clean-up treats every agent's chats the same.
- The model and effort pickers show each agent's own models and efforts, under the agent's own names. A
  model or effort an agent does not have is refused with a sentence that says so.
- Claude is shown as "Not found" when it is not installed or its path is wrong. Themes, Pets, Residents,
  Slack, residents' popups and chats say so too, with "Set it up". A new worktree starts an agent that
  can start, and is not made when none can.
- "Import Claude Sessions" is now "Import Sessions", since it lists the sessions of every agent.
- Antigravity older than 1.6.1 is refused, with how to update it, and is no longer asked for its
  conversations.
- When Antigravity offers more than one way to allow or refuse something, the permission card shows its
  own choices.
- Permission requests in Slack show the agent's own choices and what they cover.
- "Set it up" and "Switch on…" open that agent's own page in Settings. The agent menu in a chat lists
  only the agents that are on, with a way to set up another.
- A Claude turn that Apiary cannot read says so.
- If you go back to 2.0.0, Apiary asks again for Claude's path and for your answer about the usage
  meter. Sessions, notes, schedules and chats are kept.
- Up and Down in a side question's box (`/btw`) go through the questions asked there, as in the message
  box.
- The README and the app's description are about coding agents in general.
- Internal reorganisation so that more coding agents can be added, with more tests.
- Settings → Residents says when a resident cannot pause for usage, why, and what to do about it.
- The Remove dialog says when Antigravity is running somewhere without saying which conversation it has
  open.

### Fixed

- A conversation that is read back from its agent under other ids no longer loses or repeats what the
  agent ran.
- A scheduled or typed message no longer presses Enter on a permission, question, plan approval or
  folder trust box, in Claude's or Antigravity's terminal. A scheduled message or auto continue waits
  and says so; the message box keeps your text.
- A terminal where Claude asks whether to trust a folder shows as waiting again.
- A message is no longer sent twice when you switch tabs or drag the tab to another window while it is
  on its way.
- Scheduled messages are no longer lost when another is scheduled while Apiary is starting. If Apiary
  stops while sending one, it now tells you.
- An Antigravity turn that failed or ran out of quota is no longer shown as finished. The chat says so,
  and when the limit resets. A handover note that did not get through comes back to you.
- When Antigravity answers in a way Apiary cannot read, the chat says so instead of showing nothing.
- A late answer to an Antigravity permission card can no longer be taken as the answer to another card.
- Push, pull, merge, checkout and New worktree are no longer cut off after 15 seconds. A command that
  does run out of time says so, and a worktree that was created is no longer reported as failed.
- A push or pull that needs a password fails at once instead of waiting.
- Removing a session ends a chat that is only waiting, and is refused while the session is working or
  open in a terminal or another program. Where Apiary cannot tell whether a session is open elsewhere,
  Remove and Move say why and ask you first.
- Erasing chats, and the automatic clean-up, say which chats were left and why instead of counting them
  as erased.
- A removed session can be brought back with File > Import Sessions, as the remove dialog says. It is
  marked "Removed" there and comes back only when you tick it yourself, not with "Select every session".
- A chat whose agent is switched off no longer sends what you type to it. It says the agent is off,
  offers to switch it on and keeps your text, and the session keeps its badge.
- A chat started by "Continue in", by Regent or by a schedule shows even with "Run sessions as a chat"
  off, with its permission requests.
- Switching the account of a session started from "+" restarts its terminal under the new account.
- A missing session folder no longer costs you the terminal or the chat when you move between them.
- In a remote window, "New session in a folder..." starts the agent you chose, not your default one.
- File > New Session in Folder with a remote window in front no longer opens the session's tab in the
  remote window. It now says why a session did not start, and the folder picker no longer names Claude
  for another agent.
- Messages no longer name Claude for another agent's session.
- Ctrl+Z in a new Antigravity terminal no longer asks "Suspend Claude Code?".
- A setting saved in one window now holds in the others, including windows on a work machine, and an
  open Settings keeps both changes.
- Settings: Save keeps a program path you have just typed, and says why when it cannot use one.
- Settings: Privacy and Purge also count an agent's sessions that are only in a worktree of its
  repository.
- A long model name no longer breaks the message box or the model picker.
- The Send button no longer crosses the message box's edge in a narrow window with the Paper theme.
- Apiary now quits when Slack, a resident or a chat does not answer, and still ends terminals and closes
  its database. A handover note or side question no longer carries on after it quits.
- A full or read-only disk no longer stops Apiary from starting; scheduled messages are then sent only
  while it is open.
- Quitting while Apiary is still starting no longer carries on the start.
- With fish as your login shell, sign-ins, resident agents, one-off Claude work and the remote
  connection start.
- A late "yes" to Slack's "Still want it?" is carried out once, and is tried again if it could not be
  taken in.
- When an answer from Slack does not reach a session or a resident, the request stays open and the
  thread says why; a later "no" is no longer lost. Regent is told when a request it answers is no longer
  open.
- A settings or state file is no longer replaced by a partly written one when the disk takes only some
  of it.
- A settings file from a newer Apiary keeps its extra agents and default agent. A session of an agent
  this version does not know is shown with a "?" and can be read and removed, not shown as a Codex
  session.
- A folder Apiary cannot watch for changes is written to the log, and changing an update setting during
  a check no longer leaves two update checks scheduled.
- On a session tab, the time Regent nudged the session no longer covers the button that arranges the
  tab, or its close button.
- A tab's layout picker you closed with Escape no longer opens again by itself after the tabs have
  scrolled.
- A sidebar row's hover card no longer opens after the pointer has left the row, which happened when the
  row had just moved.
- An Antigravity terminal no longer sees Claude or Anthropic settings that your shell profile exports,
  the same as an Antigravity chat.
- An Antigravity session that is open outside Apiary is marked as running, and "Open anyway" works for
  it as it does for Claude.
- An agent you run by hand in a shell tab is noticed, so Apiary asks before it opens the same session a
  second time.
- A chat and a terminal can no longer both start on one session while its last chat is ending.
- A tab no longer says it is waiting for you because Claude's or Antigravity's last reply contains the
  words of a question.
- A new session whose program was not found says so, instead of opening a tab that closes at once.
- An Antigravity session you started in Apiary's own terminal no longer says in its chat that it may be
  open elsewhere.
- Errors in side questions, in Settings and on cards say only what went wrong.
- A fork of a session with no name is named by its first prompt.
- "Open new sessions in the chat" also holds for File > New Session in Folder.
- A message sent while an agent's program is missing is no longer lost: it goes with your next one. One
  that the agent may not have read says so, with "Send again".
- "Terminal" in the switch between Chat and Terminal puts the keyboard in the terminal.

### Security

- An investigation now asks before it acts. It could start in Auto, or be switched to Auto, and "Always
  allow" on a card could change its mode.
- An added Claude account's settings file that cannot be read is left as it is instead of being
  replaced, which lost its sign-in. The file stays readable only by you.
- Text an agent wrote can no longer make links or mentions in Slack's permission cards.

## [2.0.0] - 2026-12-26

### Added

- Apiary works with a second agent, Google Antigravity, beside Claude Code. It is off until you switch
  it on in Settings → Providers, and Apiary runs the `agy` you installed and signed in to. With only
  Claude in use, chats and sessions work as before.
  - Its chats and terminals sit beside Claude's, with its own models, permission modes and working
    animation. A badge shows which agent each session runs, and its limits are on the status bar.
  - Switch a conversation from one agent to the other. The whole conversation goes with it in a note
    you can edit first, and the old session stays as it was.
  - Regent and the other helpers read its sessions only after you allow it.
- Settings search results show each setting's own control, so it can be changed there.
- A notice at the bottom right says when a session or the other agent is starting, until its chat opens.

### Fixed

- A very long session title, branch, path or error no longer fills a popup. A session with no name of its
  own was called by its whole first message, so the layout picker spanned the window and "Remove this
  session?" pushed its buttons off the screen. Names now take a few lines at most, with more in the
  tooltip. Dialogs scroll with their buttons in view, and a long error is under Details.

## [1.131.0] - 2026-12-26

### Changed

- Starting a session, a fork or the other agent now says so. A notice at the bottom right, with the
  agent's own working animation, stays until the chat opens. A start that is quick shows nothing.
- Continue in the switch popup closes it at once, so the app stays usable while the other agent
  starts. If you go to another tab meanwhile, that tab stays in front.
- A switch that fails says why in a notice, and "Back to the note" reopens the popup with your text.
- A first message sent to a new session shows the working animation while the agent starts.

## [1.130.0] - 2026-12-26

### Added

- Settings: a search result shows the setting's own control, a switch, list, number or button, so it can be changed there without going to its section. Choosing the row still goes to the setting. Searching for "Antigravity" finds the switch that turns it on.

## [1.129.1] - 2026-12-26

### Fixed

- Antigravity: a session running in its terminal shows what was said there in its chat view, and reads on after each answer. It showed nothing until a message was sent from the chat. A handover to another agent carries the terminal text too.

## [1.129.0] - 2026-12-26

### Added

- Antigravity has its own working animation: the dotted spinner of its terminal in the colours of its logo, with "Generating…". It used the animation chosen for Claude, so the two were hard to tell apart.

## [1.128.1] - 2026-12-26

### Fixed

- A chat switched to Claude opens even when Claude is slow to start. It said "The new chat is not in the list", and the tab stayed on the old chat. Now Apiary says the agent is starting and moves the tab once the chat is there. A new session in a chat waits the same way.

## [1.128.0] - 2026-12-26

### Changed

- Switching a chat to another agent hands over the whole conversation, not only the first and last messages. One too long to carry goes with its newest messages whole and every earlier request shortened. The popup says which.
- A switched chat is named after the one it came from, for example "AG to CC switch: Fix the export".

## [1.127.5] - 2026-12-25

### Fixed

- The message for an Antigravity conversation that is open outside Apiary reads as a sentence: "open in Antigravity outside Apiary", not "in a Antigravity".

## [1.127.4] - 2026-12-25

### Fixed

- Antigravity: the chat of a session that is running in its terminal says that what was said there shows once you send a message. It said the session had no messages.

## [1.127.3] - 2026-12-25

### Fixed

- Antigravity: a new terminal's tab is told its conversation only once Apiary has the session. Told a moment sooner, the tab could name a session that did not open.

## [1.127.2] - 2026-12-25

### Fixed

- A new terminal closed with the app before anything was typed no longer comes back as an empty tab named `new:…`. A pane that held only such tabs goes too.

## [1.127.1] - 2026-12-25

### Fixed

- Antigravity: a change to a file is a row named Edit with the file, as Claude's are, not a block of raw JSON holding the whole file twice.

## [1.127.0] - 2026-12-25

### Added

- Google Antigravity beside Claude Code. Switch it on in Settings → Providers; it is off until you do,
  and Apiary runs the `agy` you installed and signed in to.
  - Start an Antigravity chat or terminal from any "+", or import the conversations it already has. Badges
    show which agent each session runs, once a second agent is on.
  - Its chats have Antigravity's own models, thinking levels and permission modes, and ask before they act.
  - Switch a chat between Claude and Antigravity from the agent's name in the message box. The agent you
    leave writes a handover note, which you can edit before it is sent, and the old session stays as it was.
  - Its limits show on the status bar beside Claude's.
  - Regent and the other helpers read Antigravity sessions only after you allow it.
- Codex is listed in Settings → Providers as not available yet.

## [1.126.24] - 2026-12-25

### Security

- An Antigravity chat no longer starts if agy refuses its permission mode: left to itself agy acts
  without asking, so a chat shown as Manual could have run commands unasked.

## [1.126.23] - 2026-12-25

### Fixed

- An Antigravity conversation whose folder has been deleted can be read again, instead of saying that
  agy was not found.
- An Antigravity question no longer shows agy's own name for it ("q1") above it.

## [1.126.22] - 2026-12-25

### Fixed

- A new Claude terminal no longer turns into the Antigravity conversation just started in the same
  folder, or the other way round.

## [1.126.21] - 2026-12-25

### Fixed

- Reopening an Antigravity chat, or opening its terminal, waits until the agy that had it is gone, so
  two never run on one conversation.
- Quitting Apiary leaves no agy behind: a chat still starting, a list, a load, a limits check and a
  version check are all ended.
- A new chat that is slow to start no longer holds up the next new session.
- A chat that could not be started again after an account change says so as its own agent's.

## [1.126.20] - 2026-12-25

### Fixed

- Erased Antigravity text no longer comes back by itself while its tab is open. It is loaded again
  only when a person opens the session.
- Opening an Antigravity chat never drops messages Apiary holds and agy has lost. They stay, what is
  new is added after them, and the chat says so.
- "Continue in Claude" reads the whole conversation before it drafts the note, and says when words
  typed in a terminal may be missing.
- One Antigravity conversation that cannot be saved, or a slow agy, no longer holds up the refresh of
  Claude's sessions.
- A folder reached through a link counts as the same folder when Antigravity's conversations are
  matched to it, and a late update of a finished tool call is not written twice.

## [1.126.19] - 2026-12-25

### Fixed

- A new chat now starts in the default model chosen for its agent in Settings → Providers. The
  setting was saved but not used.
- An agent last seen signed out can be started again: the menus say that it will ask you to sign in,
  where before they were disabled until Apiary noticed the sign-in.
- Regent is told about other agents only while one is switched on. With Claude alone, its
  instructions and tools are the same as before other agents were supported.

## [1.126.18] - 2026-12-25

### Changed

- Internal: what an agent can do is declared only where something asks it, and Apiary's copies of
  other agents' chats have a single writer. Both are now checked.

## [1.126.17] - 2026-12-25

### Fixed

- Erasing Apiary's copies of Antigravity chats while one is still being loaded now stops that load.
  Before, the text could be written back just after it was erased.

## [1.126.16] - 2026-12-25

### Fixed

- A session of an agent that keeps its own conversations (Antigravity) can no longer be dragged to
  another folder, which would have moved Apiary's copy of it into Claude's folder. Claude's sessions
  move as before.

## [1.126.15] - 2026-12-25

### Added

- With a second agent switched on, tabs, session rows and lists show a badge for the agent each
  session belongs to, and the "+" menus and the worktree dialog let you choose the agent.
- "Continue in Antigravity…" (or Claude) carries a conversation over with a note you can read and
  edit first. The popup says who receives it, and the two sessions link to each other.
- Fork is offered only for an agent that can fork.
- With only Claude in use, nothing looks or works differently.

## [1.126.14] - 2026-12-25

### Added

- A chat box, its menus and its messages follow the session's agent: they name it, offer its own
  modes and models, and leave out what it cannot do.
- With two agents switched on, a chip beside the model shows whose chat it is and offers to carry on
  in the other one.
- A chat says why a turn stopped short, when the agent has gone quiet (with a Stop button), and when
  the agent no longer has the conversation. A handover note from another agent is folded.
- With only Claude in use, chats look and work as before.

## [1.126.13] - 2026-12-25

### Added

- Settings has a Providers section once a second agent can be used: switch an agent on, see whether
  its program was found and signed in, set its path, pick its default model, and choose the agent
  new sessions start with. It says who receives what you type.
- The status bar shows each agent's usage meter with its badge, in a fixed order, and shortens the
  text in a narrow window instead of dropping a meter.
- Settings → Privacy can erase Apiary's copies of Antigravity chats.

## [1.126.12] - 2026-12-25

### Fixed

- An open transcript shows the new text when an agent's record of the chat was rewritten rather than added to, and goes
  empty at once when its text is erased.
- Reading a chat the other agent lost messages of keeps the messages Apiary has, instead of dropping them without a word.
  Neither can happen with Claude, and no other agent can be switched on yet.

## [1.126.11] - 2026-12-25

### Added

- Regent and the other residents can list, read and start another agent's sessions, only with the owner's consent; exports,
  erasing and the retention sweep cover Apiary's own copies of those chats. No other agent can be switched on yet, so
  nothing looks or works differently.

## [1.126.10] - 2026-12-25

### Added

- Moving a conversation to another agent with a note about where it stands, and tabs, schedules and Regent's messages that
  know which agent a session belongs to. No other agent can be switched on yet, so nothing looks or works differently.

## [1.126.9] - 2026-12-25

### Added

- Antigravity's chats: messages, its thinking, tool calls, permission cards and questions, with a copy of the conversation
  kept by Apiary. Antigravity cannot be switched on yet, so nothing looks or works differently.

## [1.126.8] - 2026-12-24

### Added

- Antigravity's terminal can be started, its screen read (waiting, working, idle), and its limits shown in the status bar.
  Antigravity cannot be switched on yet, so nothing looks or works differently.

## [1.126.7] - 2026-12-24

### Changed

- Claude's terminals, chats and one-time questions now start through the same place another tool's will, with the command
  and environment they always had. What another tool cannot do (`/btw`, `/rename`, `/login`, `/mcp`, playbooks, a restricted
  session) is refused in a plain sentence. Nothing looks or works differently.

## [1.126.6] - 2026-12-24

### Added

- The channels, stores and start options for sessions of another command-line tool, and the code that matches such a
  tool's own conversations to the session list. No other tool can be switched on yet, so nothing looks or works differently.

## [1.126.5] - 2026-12-24

### Added

- The connection to an agent that speaks the Agent Client Protocol, with no Claude value in its environment, and the badge that says which agent a session belongs to. Nothing uses them yet.
- Tests run against a stand-in for Antigravity that replays recorded conversations, so none can reach the real program.

## [1.126.4] - 2026-12-24

### Changed

- Apiary has one place that knows each command-line tool, whether it is switched on and what it can do. Only Claude can be
  used; settings for others are kept in the file and have no controls yet. Nothing looks or works differently.

## [1.126.3] - 2026-12-24

### Changed

- The session list can hold sessions of more than one command-line tool, and Apiary can keep its own copy of a
  conversation for a tool that has no readable one. Existing databases get one new column the first time this version
  opens them; every session in them stays Claude's. An older Apiary can still open the database.
- A session from a tool this version does not know is listed but cannot be started, and says why.

## [1.126.2] - 2026-12-24

### Fixed

- **A project keeps its branch on a busy computer.** When `git` took more than five seconds to answer, Apiary noted the
  folder as having no branch, or as not being a repository, and kept that until the next checkout. It now asks again.

## [1.126.1] - 2026-12-24

### Changed

- Sessions, tabs and chats now carry which command-line tool they belong to, and there is one shared description of what
  each tool can do. Everything still belongs to Claude, so nothing looks or works differently.

## [1.126.0] - 2026-12-23

### Changed

- The list of channels between the window and the main process is split into one file per area, so several pieces of work
  can add to it at once. `npm run new -- ipc <name>` takes `--group <area>`. Nothing looks or works differently.

## [1.125.14] - 2026-12-25

### Fixed

- **A chat no longer shows Claude Code's own note about an image as a message from you.** After you attach a large image,
  Claude Code tells Claude how it was scaled ("[Image: original 2828x1456, displayed at …]"); that line is now left out.

## [1.125.13] - 2026-12-25

### Fixed

- **Disk images of Apiary's updates no longer pile up in Finder on a Mac.** Opening a downloaded update mounts its disk
  image, and nothing unmounted it, even after its file was deleted. When Apiary starts, it now unmounts the images of its
  own updates that are not newer than itself. One you downloaded in a browser, or that is in use, is left alone.

## [1.125.12] - 2026-12-25

### Changed

- **A usage limit no longer brings a row of "sh can run in the background" notifications on a Mac.** Each chat waiting to
  continue had its own background job from the moment it hit the limit, and macOS announces every one. The job only
  matters while Apiary is closed, so it is now added when you quit Apiary with a chat still waiting. If Apiary is closed
  any other way, such as a crash, the chat continues when you next open it. A message you schedule yourself works as before.

## [1.125.11] - 2026-12-25

### Fixed

- **A tab no longer keeps spinning for helpers that stopped long ago.** When Claude was closed or killed with helpers at
  work, their end was never recorded, so a terminal tab opened on that session later always looked busy. Only what the
  Claude running there now started counts. The question asked before a chat takes over a terminal no longer counts them
  either.

## [1.125.10] - 2026-12-25

### Fixed

- **A chat continues by itself after a usage limit even when a background command ends while it waits.** The note Claude
  gets when a command finishes was taken for a message from you, so the waiting continuation was cancelled and its line
  above the message box disappeared. A slash command such as `/usage` did the same.
- **Writing to a chat that is still at its limit no longer stops it from continuing.** Your message cancelled the
  continuation, and running into the same limit again did not set a new one.
- **A terminal session that Claude Code has already continued is not told to continue again.**

## [1.125.9] - 2026-12-24

### Fixed

- **A pasted image shows as its picture in a chat on a Mac.** Its path was shown instead, in a session's chat and in a
  resident's. macOS keeps Apiary's files in a folder with a space in its name, and a path with a space was not taken for
  an image.
- **A queued message shows its images too**, on every system.

## [1.125.8] - 2026-12-24

### Fixed

- **Text in angle brackets no longer disappears from a chat.** Anything shaped like an HTML tag was dropped, so
  `Array<string>` read "Array" and a `<name>` to fill in was gone. It is now shown as written. HTML that formats text, such
  as a line break or a subscript, still works.
- **The message a session gets after an update shows what was stopped.** Some of its entries were empty for the same
  reason. It also no longer shows the marks around them that are meant for Claude, a command is shown as code, and the
  closing sentences are no longer part of the last item.

## [1.125.7] - 2026-12-24

### Fixed

- **A message Claude already has no longer comes back as "Queued in the terminal".** A message typed in the chat while
  the session worked in its terminal was hidden from the queue only as long as the chat held the page it is on. In a
  long session it came back, under the newest messages, once about 200 more had been written.

## [1.125.6] - 2026-12-24

### Fixed

- **Regent can read an empty GitLab list.** Asking for some fields of an answer with nothing in it (no deployments, no
  jobs) was refused as a wrong field name, and Regent took it for a failure. It now gets the empty list. The same goes
  for reading one page by page, and for status commands.
- **Slack no longer hears of a field name Regent got wrong and then put right.** A refused GitLab path is still
  reported, and the message now says when only other reads worked in that turn.

## [1.125.5] - 2026-12-24

### Fixed

- **The glow around a folded pane that is still working no longer keeps the processor busy.** Like the working
  animations in 1.125.2, it made the window work out its styles again on every frame. It looks the same.

## [1.125.4] - 2026-12-24

### Added

- **The diagnostic log says where a window's memory is.** With logging on, each window writes a line every five
  minutes, and at once when it grew or shrank by 64 MB: how much is in use, how much is freed but not yet given back,
  and how much its transcripts, chats, session tree and terminals keep. Only counts and sizes are written.

## [1.125.3] - 2026-12-24

### Fixed

- **A terminal that stopped drawing while its window was behind another now recovers.** Apiary checks a terminal that
  has stopped showing new output and rebuilds it, but a check made while the window was hidden was never made again.
  It now runs as soon as the window is back in front.

## [1.125.2] - 2026-12-24

### Fixed

- **The Orbit, Comet and Atom working animations no longer keep the processor busy.** They made the window work out its
  styles again on every frame, for as long as Claude worked. They now move without that; Atom looks the same, and the
  rocking of Orbit and Comet is slightly smoother.

## [1.125.1] - 2026-12-24

### Changed

- **A session that is done but left a command running has a still mark.** Its tab and its row in Active show a dot in
  a faint ring instead of the spinning ring. The ring still turns while Claude or one of its subagents is working.

### Fixed

- **The chat no longer says Claude is working when its terminal has finished.** When a turn left a background command
  running, the working line kept its animation and clock going, for hours in one case. It now stops when the turn ends;
  the background command keeps its own line. Regent also hears that such a turn ended, and a rename no longer waits
  for the command.
- **A message sent to a busy terminal with an image no longer stays in the chat as queued.** Claude Code records the
  image's path as `[Image #1]`, so Apiary did not recognise the message once Claude had taken it.
- **A long, busy session no longer loses or repeats messages in the chat.** Lines written while its file was being read
  could be counted twice, and later ones were then skipped, so a background task that had ended could stay listed as
  running.

## [1.125.0] - 2026-12-23

### Added

- **Regent can read a long answer page by page.** `run_status_command` and `gitlab_read` take `maxChars` (500 to 20,000):
  the answer comes in whole lines up to that size, and says which `fromLine` gives the next page. A long part that was
  read without it now says so.

### Fixed

- **Two highlighted rows next to each other no longer run together.** Rows in the sidebar, menus, pickers, the terminal
  list, the host list and Settings now have a gap between them.
- **The focus ring is whole on every control.** It was drawn outside the control, so a toolbar or list cut its top and
  bottom off (the Shell and branch buttons, folder rows). It is now drawn inside, follows the row's rounded shape, and
  keeps clear of the words on text-only buttons.
- Section headings in the sidebar line up with the rows under them, and a menu item below a divider keeps its rounded
  corners.

## [1.124.0] - 2026-12-23

### Added

- **Liquid Glass has daylight behind it.** One soft light sits behind the window and follows the time of day: pale at
  dawn, clear at noon, warm at dusk, deep blue at night. Settings → Themes → Light holds it at one of them.
- Settings are in four groups (Work, Look, Helpers, This app), and the arrow keys move through them.

### Changed

- **The front tab is part of its page.** Tabs stand in a tray, and the one in front is the page's own surface with no
  line between. What a session is doing is the dot before its name.
- Liquid Glass lets light in at the edges (sidebar, tab tray, title bar), and the page you read is one near-solid sheet.
  Buttons that finish something are near-white; colour is kept for links, focus and status.
- Every menu, hover card, picker and dialog is solid, has the same shape, and arrives with the same short movement.
- The chat has fewer boxes: your messages, tool output and questions are soft fills, the message box is one field, and
  tables have row lines only.
- The sidebar's rows are inset, headings are in sentence case, and a long branch name shortens instead of wrapping the
  folder's name.
- Settings keep one size and place whatever section is open, with every setting as a row in a card, and switches instead
  of checkboxes.
- The residents' popup has the same joined tabs, and one info button that explains the tab you are on. Offers, goals and
  activity are lists. Badges in the status bar are a face and plain words, with an amber count when one needs you.
- Scout's tickets have the number in its own column and one line of facts; click a title for the reasons and your note.
  One Backlog switch covers every section.
- Window buttons in the status bar are plain names with the sidebar's status dot.

### Fixed

- A resident's chat read at its end stays there when its popup is made smaller or the message box grows.
- A split or a dragged divider no longer pushes the front tab out of sight.
- Menus and the message box showed two focus rings at once.
- Without a graphics card, Liquid Glass no longer redraws its whole background on every hover, scroll and key press.

## [1.123.0] - 2026-12-23

### Added

- Regent can read part of what a status command writes: only some keys of its JSON, only the lines with some words, or
  from a line on, as it can with a GitLab answer. A long output says so. The command itself still runs exactly as you
  wrote it.

### Changed

- When a remote window cannot reconnect because the two machines run different versions, its banner says which version
  each one runs and which one to update, instead of "Disconnected". The connect dialog uses the same words.
- While the other machine's Apiary restarts, the banner says it is not answering yet, instead of asking you to turn on
  remote access there.

### Fixed

- A lost connection to another machine no longer also shows an "Unexpected error" notification. The banner already says it.
- After a remote window reconnects, the first pin, group or other sidebar change is kept. It was lost when a change
  had failed while the connection was down.

## [1.122.1] - 2026-12-23

### Changed

- Regent can read everything below a GitLab project's issues, merge requests, pipelines, jobs, schedules, code,
  releases, milestones, labels, environments and deployments. Before, each path had to be allowed one by one, and an
  issue's comments were refused. Variables, artifacts, hooks, keys and tokens stay closed.
- Regent can use the first eight or more characters of a session, offer, goal, check-back or escalation id. When
  they fit more than one, Apiary says so and does nothing.
- Apiary reports a refused call of Regent's in Slack only when Regent did not get it to work in the same turn.

## [1.122.0] - 2026-12-23

### Added

- Regent can read part of a long GitLab answer: from a line, only the lines with some words, or only some keys of a
  JSON answer or file. In a job log it searches the whole log.
- Regent can read a project's pipeline schedules, with their inputs. The values of their variables are hidden.
- When GitLab rejects a pipeline before making any jobs, Regent sees GitLab's reason with the pipeline.

### Fixed

- After an update, Regent no longer hears "no final answer" from a session that is only starting to carry on. A
  chat also keeps its working animation until the real answer.
- Apiary no longer reports in Slack that Regent was refused the shell in a turn you did not start. That is the
  rule working, and Regent uses its other tools.

## [1.121.0] - 2026-12-23

### Added

- Regent's Activity tab lists the messages it sent to your sessions and what became of each: sent, received,
  answered, not received, or not sent and why. The message still shows in the session itself, as "From Regent".
- Regent hears when a turn ends in a terminal or in VS Code, for the sessions it watches.
- Regent sees how old a session is, how large its conversation is, and whether its branch and folder are still
  there, before it resumes it. It starts a new session when the work is new, or when the old one is stale and
  large or its branch is gone. When it does resume one, it says so.
- Regent can send to a copy of a session and leave the original alone.
- An idle session that waits on its own scheduled checks is resumed after an update and told to make sure they
  are back; before, they silently stopped. So is a terminal session started from "+". Regent also sees when a
  session's scheduled jobs cannot fire because its Claude is not running.

### Changed

- **Apiary no longer starts a second Claude on a session that is open in VS Code or another terminal.** Regent,
  scheduled messages, auto-continue and the resume after an update say where it is open and send nothing. The chat
  box asks first; Open anyway still works.
- **On a Mac, one Install and restart is enough.** The new version is copied while Apiary is still open, so it
  closes only for a moment. If an update cannot be installed, Apiary says so and stays open.
- Your message to Regent always gets its own turn. A session event or check-back that arrives meanwhile waits,
  and your message goes first.
- What Regent watches, and which answers it asked not to hear, survive a restart. It is told once of a message a
  session never received; nothing is sent again by itself.
- Connecting to another machine waits up to 45 seconds for SSH instead of 15, and shows "Connecting to …" while it
  tries. Choosing the machine again meanwhile does not start a second attempt. The messages say whether SSH could
  not be set up or the machine did not answer, and which side to update when versions differ.
- Regent's list of offers includes those a rule approved and ran, and finished ones from the last day, with what came
  of each. It is told what happened to an offer as it makes it, so it no longer asks about one that already ran.
- Regent sees up to 24,000 characters of a status command's output and is told when some was left out, and asks for
  a GitLab runner's newest jobs first.

### Fixed

- Stopping a session on a busy computer no longer leaves the commands it had started running with no owner.
- Regent can read what a merge request changes in GitLab; before, that read was refused. When a GitLab answer is too
  long to show whole, Regent is told that it was cut and how to read the rest.
- Changing the model in an idle chat no longer leaves the working animation running, or makes Regent think the
  session is stuck.
- News for Regent that was waiting when Apiary closed or updated is no longer lost: it gets it once at the next
  start, with the time it was raised.
- Apiary no longer offers or downloads a version that is already installed. Opening it while it is being updated
  brings up the new version.
- Installers Apiary downloaded are removed from Downloads once they are not needed. Files you downloaded yourself
  are kept.
- An escalation Regent could not answer because the session is open elsewhere stays open.

### Security

- Regent can no longer run shell commands or change files in a turn you did not start, such as when a session
  finishes or escalates. It uses Apiary's own tools, starts a session, or asks you.

## [1.120.0] - 2026-12-22

### Added

- Sign in to Anthropic's `ant` command line from Slack. When a session says its `ant` login ran out, Regent
  offers it in the thread. Reply `login ant`, open the link and reply with the code: no ssh tunnel is needed.
  Apiary checks that the sign-in works, tells you when an exported API key overrides it, and tells Regent so the
  waiting session can go on. The link and the code never reach Regent or the diagnostic log.

### Fixed

- A sign-in code sent to a Slack thread after the sign-in timed out is no longer passed to Regent.

## [1.119.2] - 2026-12-22

### Fixed

- Apiary no longer says in Slack that Claude refused its login when a resident only wrote about some other
  login that ran out. It now goes by the authentication error Claude Code itself reports.

## [1.119.1] - 2026-12-22

### Changed

- **Releases take minutes, not an hour.** CI runs every check on Linux and macOS and builds the
  installers at the same time, on GitHub's machines. A tag then only signs and publishes the
  installers built from exactly the commit that passed; before, each check ran up to five times,
  one after the other.

### Fixed

- The Linux end-to-end tests no longer fail now and then with "Missing X server": the virtual display
  reset itself whenever one test's app quit, and refused another that started at that moment.

### Security

- Before the update feeds are signed, every installer is checked byte for byte against the feed that
  names it, and a file no feed names stops the release.

## [1.119.0] - 2026-12-22

### Added

- Settings → Proactive → Status commands: commands you write that Regent may run in the turns it starts
  itself, where it has no shell. Regent picks one by its name and runs it exactly as you wrote it, with
  nothing added, for at most 30 seconds. The list starts empty and only you can change it. They run
  without a shell, so put a pipe or a variable in a script and name the script. What a command writes
  goes to Anthropic with the rest of Regent's turn; the diagnostic log gets only its name.

## [1.118.10] - 2026-12-22

### Added

- Regent can read a GitLab runner and its jobs by the runner's id, so it can tell what is holding a queue.

### Fixed

- Regent could not read a merge request's notes and discussions, or a file in a repository, although it
  was told it could: a second list of allowed paths refused them. There is now one list. A file comes back
  as it is written, from its start.

## [1.118.9] - 2026-12-22

### Changed

- Regent's check-backs and its regular situation review now share one wake when they fall due within 30
  seconds of each other. They were separate turns, seconds apart, over the same picture. Routines still
  get a turn of their own.

## [1.118.8] - 2026-12-22

### Changed

- A session that escalates to Regent and then ends its turn wakes Regent once, not twice. The end of
  that turn is no longer reported when it comes within a minute of the escalation, which now says where
  to read the final answer. An interrupted turn, or one with background tasks still running, is still
  reported.

## [1.118.7] - 2026-12-22

### Fixed

- When Regent asks not to hear a session's routine answers (`quietWhen`, for example "Relay check: all
  quiet"), that now lasts until it stops watching the session. It was kept in memory only, so after every
  restart of Apiary Regent was woken by each of those answers again.

## [1.118.6] - 2026-12-22

### Security

- The diagnostic log (Settings → Diagnostics, off by default) no longer holds the start of what you
  typed when you edited one of Regent's offers, or the text of Regent's check-backs. It names only the
  kind of note and its id. Since 1.114.0 it could; a log written before this version still holds them
  until you clear it or it ages out.

## [1.118.5] - 2026-12-22

### Fixed

- While you are on holiday, Apiary no longer posts to Slack that Regent's Bash call "came back refused
  or failed: Exit code 1" when the command simply ended with an exit code, which often only means
  nothing was found. A command that could not run at all is still reported, now with the reason.

## [1.118.4] - 2026-12-22

### Security

- The build tools use plist 5.2.2, which fixes a denial of service in its binary property-list parser
  (GHSA-rwwr-mcmf-whxp). plist only writes the Mac app's Info.plist while building; it is not in Apiary.

## [1.118.3] - 2026-12-22

### Fixed

- Apiary no longer hangs at startup when it is started over SSH after the machine restarted. With
  nobody signed in at the desktop, Ubuntu's login keyring is locked, and Apiary waited forever for
  the Claude and Slack sign-ins it keeps there. It now starts what it can and waits for the rest:
  Regent, scheduled messages and sessions under an account with a sign-in token begin once the
  keyring is unlocked, with no restart needed.
- Running `apiary --background` while a background Apiary was already running with no display crashed
  the running one, and its sessions with it. It now says Apiary is already running and leaves it alone.

### Added

- `apiary --background` and `apiary --update` ask for your Ubuntu login password when the keyring is
  locked, and unlock it. This also works for an Apiary that is already running and waiting. The
  password goes only to Ubuntu's keyring; Apiary does not keep it. Press Enter to skip.

## [1.118.2] - 2026-12-22

### Fixed

- A chat in a remote window could freeze on an old state: no working animation or Stop button while
  Claude worked, and the previous turn's "Crunched for 3s" still showing, with only new messages
  appearing. A busy connection kept just the newest of the updates it was holding back, which lost the
  ones before it. They are now combined, and a window that has fallen behind keeps asking to catch up.

## [1.118.1] - 2026-12-21

### Changed

- **Dependencies.** chokidar 6.0.1, @eslint-react/eslint-plugin 5.30.9, @fontsource/inter 5.3.2,
  @playwright/test 1.66.1, dependency-cruiser 18.9.1, electron 45.8.2, eslint 10.17.0, js-yaml
  5.6.1, knip 6.57.0, marked 18.4.2, minimatch 11.0.20 and typescript-eslint 8.76.0 (#74).
- **GitHub actions.** softprops/action-gh-release 3.0.6 (#73).

## [1.118.0] - 2026-12-21

### Added

- Sessions carry on after an update. When an update restarts Apiary (the banner or `apiary --update`),
  every session that was mid-turn, running background tasks or subagents, or waiting on a question
  is resumed and told what stopped, so it can pick its work up again; idle sessions are left alone.
  On by default (Settings → Updates). A second setting, off by default, does the same after Apiary
  stops unexpectedly; the event is logged either way.

## [1.117.5] - 2026-12-21

### Fixed

- The e2e suite's terminals no longer run the developer's own shell profile. Every terminal and chat
  starts through `$SHELL -l`, which read the profile on the machine running the suite (nvm and the
  rest): 0.4 s a start on an idle Mac, up to 39 s on a loaded one, so specs that wait for a `claude`
  to start timed out and stopped a release tag. A stand-in shell runs bash with the run's throwaway
  home; specs on the real `claude` keep the real shell.

## [1.117.4] - 2026-12-21

### Fixed

- After a scroll settles with the pointer resting on a sidebar row's split button, the layout picker
  comes back. The row's own hover card opened as well and, since only one card may be open, closed
  the picker.
- Two component tests that failed on a loaded machine (the nightly at 60% CPU): the layout picker
  test moved its fake clock once, so a late scroll stranded the reopen, and the copy test copied
  before the copy handler was attached.

## [1.117.3] - 2026-12-21

### Fixed

- `remind_me_at` sets the new check-back when `replaces` names one that is no longer waiting, and says
  nothing was dropped. Regent most often names the check-back that woke it, which was retired as it
  fired, so the call was refused, nothing was set, and Apiary sent a holiday alert about it.
- The holiday watch quotes a refused call as written. It showed every digit as `#` (a check-back id
  read `f#e#bf-…`) and ended with two full stops.

## [1.117.2] - 2026-12-19

### Fixed

- The holiday watch no longer says Regent "has not finished a turn for 6 hours while on duty" when Regent is off duty. An open Slack task keeps Regent awake outside its schedule (its status reads idle, not asleep), and the watch took that for duty, so a weekend counted as silence. It now counts only hours inside Regent's schedule, starting again when duty starts.

## [1.117.1] - 2026-12-19

### Added

- A nightly resource budget (`npm run test:budget`, `nightly-budget.yml`): Apiary runs on a library
  with a 600 MB and a 250 MB transcript, 200 small sessions and an old pasted image, and main's peak
  memory, its heap after the background work, its idle CPU and the renderer's memory must stay under
  set limits. It fails on 1.116.3 (main peaked at 1.5 to 2.1 GB) and passes on 1.117.0 (337 MB). A
  failure files a `nightly-budget` issue, and no release goes out while it is open.

## [1.117.0] - 2026-12-19 (not released on its own: shipped in 1.117.1)

### Fixed

- Apiary no longer holds over a gigabyte of memory it has finished with. A minute after every
  launch, and once a day after that, the privacy sweep checked whether any transcript still names a
  pasted image older than the retention period by reading each whole transcript into memory at once. With a 926 MB transcript in the
  library, main's heap rose to 2.2 GB. macOS then kept the freed pages, so Activity Monitor showed
  Apiary at 1.1 to 1.6 GB while it held 20 MB. Transcripts are now read 1 MB at a time.
- The same sweep could delete a pasted image that only a transcript over 512 MB still names: such a
  file was too large to read as one piece of text, so its images counted as unreferenced.
- Help text in Settings that mixes bold words or a path into a sentence reads as one paragraph
  again, instead of breaking onto a new line at each one (Diagnostics' "What goes in it").

### Added

- Settings → Diagnostics → Memory: "Save heap snapshot" writes a snapshot of what main and each of
  its background threads hold, and shows the files. Each save replaces the last. "Delete my data"
  removes them with the logs, since they hold whatever was in memory.
- The diagnostic log's memory sample also records main's memory outside its heap, each background
  thread's heap, and main's private memory (on macOS the footprint Activity Monitor shows), so held
  memory like the above shows in the log.

## [1.116.3] - 2026-12-18

### Changed

- CI runs the component tests in a job of their own, beside the unit and integration tests rather
  than after them. One after the other they took 14 of the job's 15 minutes, and a slow runner went
  over and was cancelled.

## [1.116.2] - 2026-12-18 (not released on its own: shipped in 1.116.3)

### Fixed

- The test that a killed shell terminal leaves a `nohup` job running no longer fails on a busy
  machine: it killed the shell as soon as the job's pid was written, before `nohup` had ignored the
  hangup, so the job could go with the shell. It now waits until the job runs its command.

## [1.116.1] - 2026-12-18 (not released on its own: shipped in 1.116.2)

### Fixed

- The reference-card test no longer fails on a slow machine: it moved the pointer away after each
  link, so a card left open by the sidebar row the click left the pointer on could still be the one
  hovered. It now moves away and waits for no card before hovering each link.

## [1.116.0] - 2026-12-18 (not released on its own: shipped in 1.116.1)

### Added

- `read_session` takes `lastAnswer: true` for only a session's last answer, whole, with its line
  breaks, paged with `offset`. It also takes `fromLine` to read on from a line, and each page says
  where to read on. Its default length is now 4000 characters, so a proactive turn can read a long
  answer without the output being archived. An argument it does not take (such as `tail`) is refused
  with the list of the ones it does, instead of being ignored.
- `watch_session` takes `quietWhen`: a turn whose final answer starts with those words (say "Relay
  check: all quiet") is not passed to Regent, unless the turn was interrupted.
- `start_session` takes a `title`, a short name for the session in the sidebar and in every event and
  answer about it, instead of the whole first message.
- `session_jobs` lists what a session runs besides its turns: the jobs it scheduled for itself
  (CronCreate, minus the ones deleted) and its background tasks still running.
- Each wake's snapshot lists the offers that settled since Regent's last wake (approved and run,
  declined, expired or replaced), with what came of each, such as the session an investigation
  started. A settled offer never causes a wake of its own.
- `remind_me_at` lists Regent's other waiting check-backs, and takes `replaces` to drop the one a new
  check-back repeats. Nine check-backs about one task had piled up and fired at once.

### Changed

- An `fyi` or `done` escalation says no answer is needed. A newer escalation from the same session
  closes that session's open ones of those kinds, and the list Regent gets when it starts names only
  the escalations still waiting on an answer.
- A session's turn end for a Slack task, with nothing left running, now says the task is open and that
  `finish_task` closes it. Regent's prompt says that a summary posted with `slack_post` leaves the task
  open, and that `list_tasks`, not its memory, says which tasks are open. Regent had remembered a task
  as finished after its context was compacted, and reported the task's events as a bug.
- Tool answers that name a session (such as `answer_escalation`'s "Answered; sent to …") use the
  first line of its title, cut to 80 characters. A title that was a whole prompt cost about 1,500
  tokens per answer.

### Fixed

- A session's turn that ended with no text after its last tool call reaches Regent as "Its turn ended
  with no final answer", instead of an empty fenced block.

## [1.115.0] - 2026-12-18

### Added

- While you are on holiday (Proactive settings → Away), Apiary watches Regent for you and says in
  your Slack channel when something is wrong: a new kind of tool call that came back refused or
  failed, a setup problem (such as `node` not found), or no finished turn for 6 hours while on duty.
  Each problem is said once, at most 6 lines a day.
- Regent's Activity tab lists its tool calls that came back refused or failed since Apiary started:
  the tool, how often, when last and what it was told.

### Fixed

- Regent sees the input of every Apiary tool from the start. Claude Code used to hold the tools back
  behind its tool search, and Regent then guessed argument names; most of its refused calls came
  from that.
- Regent's calls are read the way it actually writes them:
  - an offer with `high`, `medium` or `low` importance;
  - choices shaped like tool calls (`{ tool: 'start_session', … }`) or with `text` for the message;
  - a subject with `kind` for its type;
  - `text` for `remind_me_at`'s `about`, `message` for `send_to_session`'s `text`, and `value` for
    `note_put`'s `text`.
- A check-back may be up to 1000 characters. It was refused over 300 by the tool, and one over 500
  vanished when Apiary restarted.
- `gitlab_read` can read a repository file (`/repository/files/<path>/raw`).
- Records that Apiary drops when it loads Regent's proactive state are now logged with their counts,
  rather than vanishing silently.
- Regent's instructions name the Apiary tool to use in place of the shell or Edit in a proactive
  turn.

## [1.114.1] - 2026-12-18 (not released on its own: shipped in 1.115.0)

### Fixed

- Regent can answer another session that messages it directly. A turn opened by such a message ran
  as proactive, so Regent's SendMessage reply was refused and the sender never heard back. Now
  SendMessage is allowed in that turn, to that sender only; everything else stays as closed as before.
- The MR desk no longer shows an Approve button and an `approve !N` chip for the same MR: a chip
  that repeats a button is left out.
- Reply chips come only from the code right after "reply", "say" and the like, joined to it by
  "or", "and" or commas. A name in code later in the sentence (`rowDataKey`) was offered as a reply.
- `draft 1.1` (or 1.2, 1.3) offers `draft 1.2` and `draft 1.3` as chips too.
- A ranked list in a resident's chat draws every rank number alike. The first bold text of each
  paragraph was drawn in the accent colour, so `1.1` turned blue and `1.2` did not.

## [1.114.0] - 2026-12-18

### Added

- Auto continue after a usage limit. Turn it on for every chat in Settings → General, or for one
  chat in its chat settings (the "/" menu). When a session stops at the 5-hour or weekly limit,
  Apiary sends "continue" two minutes after the limit resets, even while Apiary is closed and
  across a restart or a reboot. It reads the limit from the session file, so no Claude usage is
  spent to notice it. A chat that has it on while the global setting is off shows an "Auto
  continue" pill over its message box, and a waiting continue shows "Limit reached — continues at
  …" with Cancel. Sending anything yourself, turning it off, or removing the session cancels it.
- Suggested replies are toggle chips. The MR desk's (and any resident's) offered replies, such as
  `draft 1.1` and `draft 1.2`, fill the message box when pressed, so several go in one message.
  Long lists group by MR, with select all, a filter and an "N selected · Clear" summary.
- The MR desk shows Approve !N and Publish notes !N buttons whenever its message says an MR is okay
  to approve or its review notes are not posted yet.
- Regent's `gitlab_read` reads an MR by `mr:group/project:iid`, with its notes and discussions.

### Changed

- Regent's chat shows only what a person needs: short labels with the time ("Check-back: …",
  "Looked at <session title>", "Checked signals") instead of ids and lists. Check-backs due
  together are one line, and turns where Regent found nothing to do are hidden from the chat and
  listed in Activity.
- Scout's ticket digests show each ticket as a bold linked title, a line of chips (type, size,
  why) and a short quoted code check, with space between tickets. The pool reads in words, and is
  left out when "assigned to you" already says it. The Tickets tab folds a long reason behind
  "more".
- Regent's claude starts with `--name`, and its prompt names its escalation, pipeline-watch and
  holiday tools. The `offer` tool says what its subject and choices look like.

### Fixed

- Check-backs that already fired no longer come back after a restart; any more than 12 hours
  overdue at start are dropped.
- Regent can use tool search in its own turns, post to and finish a Slack task it serves, and
  message that task's sessions, whatever started the turn. A reply that reopens a finished task
  says so.
- `send_to_session` says when a message was queued or is held behind a prompt; `read_session`
  shows what a session is waiting on, with times. Playbook fill-ins with defaults use them in
  sessions Regent drives. `find_sessions` leaves out residents' own sessions and shortens titles.
- The MR desk's signals name their author and repeat only when something changed. A stuck
  pipeline is reported after at least 5 minutes, and later when a runner is online.
- A message scheduled on Linux is no longer lost when the machine restarts: it is an enabled,
  persistent user timer instead of a transient one.
- In the "/" menu, typing the start of a command ranks it above a chat setting that also matches.

## [1.113.1] - 2026-12-17

### Fixed

- Regent no longer treats your message as one of its own wakes after a burst of check-backs.
  Claude Code takes lines that queued up while it was idle as one message, and Apiary read them as
  one line that matched none it had sent, so every check-back stayed unanswered and your next
  question ran with the shell and tool search blocked. Each line of such a message now counts on
  its own; a chat's queued messages leave the "Queued" row the same way.
- The Claude usage item no longer says "unavailable" while the usage endpoint turns Apiary away
  (HTTP 429) or Claude Code's sign-in token has expired (HTTP 401). Every Claude chat and resident
  Apiary runs reports the account's 5-hour and weekly use on each turn, and the item now shows
  that. Its hover says what a 401 or 429 means.
- A permission box Claude asks in a session's terminal ("Do you want to proceed?") now shows in the
  chat too, with what the tool will do, its options and Answer in the terminal, as a question did.
  Every recorded waiting screen must now give the chat a card, and the lower-case
  `esc to cancel` footer newer Claude Code draws counts as a waiting prompt.

## [1.113.0] - 2026-12-16

### Added

- Worker sessions can reach Regent. Every Claude session Apiary starts in a project gets an
  `escalate_to_regent` tool: a question, blocker, decision, done or FYI, with urgency, options, a
  deadline and whether the session is waiting. Regent receives it as a `[Session escalation]` turn
  and answers with `answer_escalation`, which reaches only the session that asked.
  `list_escalations` shows open items, which survive Regent's restarts (`escalations.json`).
  Escalations are covered by Privacy: the data retention sweep, the export, and the purge of
  Regent's and residents' history.
- Regent can start its own Slack thread with `slack_new_thread`, and your replies in it come back
  to Regent like a task you started. Outside your own turns it posts only what meets your Slack
  reach settings for the current presence, at most one post every 15 minutes (urgent posts are
  exempt from the gap) and 12 a day.
- A holiday range in Settings → Proactive ("Away from … to …"). Every day and hour in the range,
  weekends included, counts as away, and Regent's status shows it.
- Scout's ticket sections (Top picks, Data-loss bugs and the rest) fold and unfold from their
  headings, and each fold is remembered. A search still shows matches inside folded sections.
- Open Remote Session: a trash button on each host in the dialog, and File → Open Remote Session → Remove Host, take stale hosts off the list. Your ssh config and Tailscale are never edited, and connecting to a host again brings it back.

### Changed

- `watch_session` no longer needs a Slack task. A session Regent watches without one reports each
  turn's end to Regent directly.
- Regent's `gitlab_read` accepts paths the way Regent writes them: `group/project` without
  encoding, with or without `/api/v4` or a leading slash, and with `/` or `:` in query values. It
  can also read one pipeline, an MR's pipelines, the MR list, an issue, and a job's log (the last
  300 lines).
- Regent's `offer` tool lists every subject and choice shape it accepts, accepts near misses (a
  number written as text, `merge_request`, `group/project!123`), adds a goal subject, and names
  the accepted shapes when it refuses.
- Settings: every setting says what it does in a line under it, including Proactive's Shadow mode, Limits and Routines, and Accounts' default account. A test keeps it that way.

### Fixed

- Regent reported times on the wrong day. It was given UTC timestamps (`07:04Z`) with no local
  clock, so it turned "5:34pm today" into "5:34pm yesterday". Every turn now carries the local
  date, time and time zone. Times Apiary hands Regent, including GitLab's, are local with their
  offset (`2026-12-15 17:34 +10:30 Tue`).
- "Refresh playbooks" now shows that it is working: the item spins while it reads, then says how
  many playbooks are available, or why it failed.
- A session Regent drives no longer sits for hours on a prompt nobody sees: a playbook asks Regent for its values instead of drawing a form, and a permission prompt, question or form on a driven session's screen reaches Regent, which answers it or asks you and passes your answer on.

### Security

- semver is at 7.8.6 and 6.3.2 everywhere, including the updater Apiary ships, fixing a regular-expression slowdown in range parsing (GHSA-rfgr-cjwv-66j6).

## [1.112.2] - 2026-12-16 (not released on its own: shipped in 1.113.0)

### Changed

- Tests name their example machine `work-laptop` instead of a real host name.

## [1.112.1] - 2026-12-15

### Fixed

- Regent's messages reach a session whose terminal is busy. Apiary used to wait for the terminal's
  turn to end so it could take the session over as a chat, and dropped the message after 30
  minutes. It now pastes the message into the terminal at once, as the chat box does, and Claude
  takes it in when its current turn ends. A terminal at rest is still taken over as a chat.

### Changed

- A commit is refused when an added line names one of the maintainer's machines, read from a list
  kept in the git directory and this machine's host name.

## [1.112.0] - 2026-12-15 (not released on its own: shipped in 1.112.1)

### Added

- Settings → General → "Open Apiary when you log in", on macOS and Linux. On macOS it is a login item. On Linux it writes `~/.config/autostart/apiary.desktop`, marked as Apiary's own, so turning it off removes only that file. An AppImage starts with `--no-sandbox`, as Ubuntu 24.04 and later need. The window opens as usual. At startup the macOS login item is changed only when it differs from the setting, so one you added by hand is left alone. Checked on Ubuntu 26.04 with the `.deb` (`tests/remote/autostart/run.sh`).
- Scout's popup has a Tickets tab with every digest section: Top picks, Data-loss bugs, Needs clarification and the rest. Each row shows the `#iid` (it opens the ticket), the title, the pool, type and size, and why it is listed.
  - Add a note to any ticket. Notes stay on this computer and never go to GitLab. Blur or Enter saves, Escape cancels, and an empty note removes it.
  - Move a ticket to your backlog and it leaves the list, so the next ticket takes its place. Each section has a "Show backlog" switch, remembered per section.
  - The search box finds a ticket across every section by its number (with or without `#`), title or note, backlogged tickets included.
  - Privacy export and erase cover the notes and backlog.
- `tka note`, `tka backlog`, `tka unbacklog` and `tka list --json` in the bundled Scout program. The markdown list shows notes. A ticket in your backlog is left out of the ranking until you take it back.
- Regent can keep a repeating schedule. Ask it to "every weekday at 9 check …" and it saves a routine, the same kind as Settings → Proactive → Routines, with no seven-day limit. It does so only in a turn you started, in Apiary or from Slack, and never on its own. A routine Regent saves can never allow investigation: only Settings can set that. Regent can also list your routines.
- An info icon on each resident menu item (Scout's "What's for me", the MR desk's actions, Open chat, Settings…) and on each Regent tab (Offers, Goals, Activity, Chat). Hover or focus it to see what the item does.
- A resident's "reply `approve !1922`" now comes with a button that sends that reply. Buttons show only on the newest answer, and turn off once pressed.

### Changed

- Settings → Accounts says "This computer's Claude login" on Linux and Windows instead of always "This Mac's".
- Regent shows "Possible matches" session cards only for a short message that starts by asking for a session ("open…", "find the session…", "where did…"). A longer question that merely contains "find" no longer brings them up.
- A resident's answer is stamped with when it finished. A question sent while the resident was still answering now appears above the answer, not below it.
- Scout's empty "What's for me" now says "No new comments on your tickets need you."
- Each resident's popup remembers its own last tab.

### Fixed

- The Linux `.deb` now depends on ALSA (`libasound2t64 | libasound2`). On a minimal Ubuntu, Apiary did not start: `libasound.so.2: cannot open shared object file`.

## [1.111.0] - 2026-12-14

### Added

- Sign Claude in again from Slack. When a resident's answer is Claude refusing its login, Apiary posts once in the channel; reply `login` and it runs `claude auth login` on the machine, posts the sign-in page's link, takes the code you reply with, and restarts the residents once signed in. `cancel` stops it, and it stops by itself after 10 minutes. No browser opens on the machine, and an account with a sign-in token is told to make a new token instead. See "Signing Claude in again from Slack" in `docs/slack.md`.

## [1.110.0] - 2026-12-14

### Added

- Settings → Accounts → "Add sign-in token…": paste a token from `claude setup-token` and that account's Claude sessions and residents stay signed in for a year without a browser login. The token is sealed by the system keychain, opened once when Apiary starts, and never shown again; each `claude` of the account gets it as `CLAUDE_CODE_OAUTH_TOKEN`. Change or remove it from the same place.
- In a token's last two weeks the account's row says how many days are left, and Apiary sends a system notification once a day, with what to do.

## [1.109.12] - 2026-12-14

### Fixed

- The release script no longer stops on old tags whose release failed and was replaced by a later one; it stops only for a tag newer than the newest published release, so `--allow-gap` is no longer needed every time.
- CI, the release and the nightlies install Ubuntu packages through `scripts/apt-install.sh`, which drops the runner's Microsoft apt repository first: its 403 failed `apt-get update` and the whole job before any test ran. The shellcheck step no longer installs shellcheck when it is already there.

## [1.109.11] - 2026-12-14

### Fixed

- The bundled resident programs' Python tests drop the `GIT_DIR` that a push hook in a linked worktree exports. They inherited it and ran their throwaway repos' git against Apiary's own repository: commits on the branch being pushed, `core.bare` and a fixture email in its config, and a refused push.

## [1.109.10] - 2026-12-14

### Fixed

- An offer could be posted to Slack twice, once on its own and again under the morning brief that named it, when the brief was built before the first post was recorded. A brief now checks the offer's current record.

## [1.109.9] - 2026-12-14 (tagged, never released: the release's e2e run found the fix in 1.109.10)

### Changed

- Dependency updates from Dependabot (#67, #68): Electron 45.6.1, Playwright 1.65.2, DOMPurify 3.5.1, marked 18.4.0, the bundled fonts and the lint and build tools, and GitHub Actions' `setup-node` 7.2.0 and `action-gh-release` 3.0.5.

## [1.109.8] - 2026-12-14

### Added

- Closing a window that has two tabs or more by its X (or Cmd+W) asks first, as a browser does, with a "Don't ask again" box. Settings → General → "Ask before closing a window with more than one tab" turns it on or off. Quitting Apiary never asks.
- File → Reopen Closed Window lists the last 10 windows closed while others stayed open, by their tabs and the time they closed, and opens one again with its tabs and columns. The list survives a restart.

## [1.109.7] - 2026-12-14

### Changed

- A resident's chat popup is the same size in every Apiary window: resizing it in one window resizes it in the others, open or not. Where it sits stays each window's own.

## [1.109.6] - 2026-12-14

### Changed

- Scout's updates list tickets only: the "Unlinked branches" lines (your branches tied to no ticket) are gone, and a new such branch no longer counts as a change.

## [1.109.5] - 2026-12-14

### Fixed

- An image you paste into a resident's chat shows as its picture in the conversation, under your words, and opens large on a click; it used to show as its file path. The resident always received the image.

## [1.109.4] - 2026-12-14

### Fixed

- Regent's chat links `#12` and `!34` too. Regent has no GitLab project of its own, so it links to the one project the MR desk and Scout name; when they name different projects it links none rather than guess.

## [1.109.3] - 2026-12-14

### Fixed

- A link to a GitLab work item page (`…/-/work_items/2744`, how Scout links its tickets) shows the ticket's hover card, as an `…/-/issues/` link does.

## [1.109.2] - 2026-12-14

### Fixed

- A long transcript stays quick while a session streams: since 1.107.0 every message arriving re-drew every message on screen (the playbook "Following" rows' lookup changed with each message and reached each row), so following a busy session cost a few hundred row renders per update. Only a playbook call reads that lookup now.

## [1.109.1] - 2026-12-14

### Fixed

- Regent no longer reports "Regent's tool guard needs Node.js" on a machine where node comes from nvm, fnm, volta, asdf or mise and the login shell Apiary asks does not load it (a packaged Apiary started without `SHELL` asks `bash -l`, which skips the `.bashrc` that loads nvm). It now looks in those version managers' folders, following nvm's default alias, then `/usr/local/bin`, `/opt/homebrew/bin` and `/usr/bin`.

## [1.109.0] - 2026-12-12

### Added

- Docs for proactive Regent: ADR-0028, an architecture page, a GDPR review section for the five new processings, and a Slack guide for offers and commands.
- Export, "Delete my data" and the retention sweep cover proactive Regent's offers, goals and action log; withdrawing Slack consent can also delete Regent's recent posts.
- An offer reaches Slack once, and its thread hears what came of it: the morning brief names an offer Regent already posted instead of posting it again (so a reply under the first post answers it), and the result of an approved offer, a refusal or the reason it was superseded is posted in that offer's thread (with the Proactive Slack consent, outside shadow mode).
- Proactive Regent's morning triage and stuck-build stories run end to end in the real app against a stand-in Regent, GitLab and Slack (`tests/e2e/proactive.spec.ts`), with a verify drive and a feature page for it; the two title-bar e2e tests that only drove the renderer moved to a component test.
- Investigation sessions are read-only by tool policy and a shell guard, on every start Apiary makes (chat, terminal, resume, fork), also after the session is archived and restored and when `/clear` or a fork moves it to a new session id; no message can be scheduled into one (the OS job's claude would carry no restriction): file-editing tools are denied, the permission mode never skips prompts, a PreToolUse hook refuses `git push` and GitLab writes in their common spellings in any mode, and the read-only token stops GitLab writes at the server. It is a guard against mistakes, not a sandbox. An approved "investigate" offer starts one, and its slot in the executor's cap is free once its session ends; the restriction stays while the session exists. Messages Regent sends into a session are labelled From Regent (a person typing that prefix does not get the label), and a session Regent nudged says when, on its tab and in its header.
- Regent knows how to handle proactive turns: routines, situation reviews, check-backs and edited offers, ending a routine with the morning brief.
- The engine joins it up: signals wake Regent in batches, offers reach you where you are, approved offers run, and coming back shows what happened while you were away.
- Learn from my history: one click reads your sessions' topic summaries once and suggests rules and routines for you to tick; nothing is kept from the scan.
- The MR desk reports conflicts, failed MR pipelines, reviewers asking for a pipeline run and stale drafts to Regent.
- Proactive Regent's foundation: offers, goals and settings (off by default). Six channels (`proactiveState`, `proactiveAnswer`, `proactiveGoalAction`, `proactiveRuleAction`, `proactiveUndo`, `proactiveChanged`), two private files (`proactive.json`, `proactive-actions.json`) and a `proactive` setting.
- Regent's write tools refuse to act on their own unless you approved an offer or taught it a rule; CI retries and cancels go through a card in GitLab's own words.
- Regent works out whether you are at the machine, away or outside your hours (away detection is off unless you turn it on), and picks Apiary or Slack accordingly.
- Regent notices a session waiting on an obvious go-ahead, a pipeline run its session never followed up, and a session that died or stalled.
- Regent learns from your answers and from what you do yourself (actions only, no text), and offers to stop asking once you have said yes to the same thing three times.
- Regent's popup has Offers, Goals and Activity tabs: answer offers, confirm or dismiss goals Regent inferred, and see what it did on its own.
- Regent keeps a board of your goals, inferred ones marked as such, and the pipelines, MRs and sessions each depends on.
- Regent watches the pipelines your goals and routines depend on, with one batched GitLab call per project, and notices stuck, overrunning, blocked, failed and finished runs.
- Proactive turns have no shell: Regent can act only through Apiary's own tools while it works on its own (a hook reads what started each turn), and a turn claude starts itself after a background task now reports the turn that started the task (a proactive one stays proactive). The same hook never pre-approves a tool (it only denies; Claude Code's permission flow still decides everything else), fails closed when it errors or `node` is missing, and blocks the common spellings of `git push` and of GitLab CI and merge-request writes in Regent's shell in every turn but your own (your own request, in the popup or on Slack, keeps Claude Code's normal permission prompt, as before proactive mode) (flags after the path, `-C`, `env` prefixes, `bash -lc`, shell keywords, glab aliases, line continuations, `glab api` with fields). It is a guard against mistakes, not a sandbox.
- Routines run at their time on their days; Regent can set itself a check-back; after the machine wakes, overdue items run once each, in order.
- Each kind of proactive processing waits for its own consent; away detection reads nothing until you allow it.
- On Slack, each offer is a message with numbered choices; reply in its thread. `off today`, `back`, `pause 2h`, `brief` and `goals` work in the channel.
- Settings → Regent → Proactive: hours, away detection, how much Regent may do alone, learned rules, routines (with Run now), shadow mode, and a consent box per kind of processing. Two channels (`proactiveRunRoutine`, `proactiveSetAgentToken`) back Run now and the read-only GitLab token field.

### Fixed

- An approval shows what it approves: each choice on an offer card names its target from Apiary's own data (session title and short id, resident, folder and worktree, or CI project and job) with the full message or prompt in a scrollable block ("Show all" when long); a choice whose target Apiary cannot find says so and cannot be approved. Slack posts name the target and carry the whole message when it fits; when it would be cut, the post says to open Apiary and a Slack "yes" for that choice is refused. Choices are keyed by place, not label.
- The withdraw dialog stays open and lists each item that was not erased, with the reason, when a purge item fails, instead of closing as if the data were gone.
- The chat clause on a message sent while the chat is being stopped failed on a loaded machine: it waits for a full turn from a chat process started through a login shell under the default 5 s; it now waits 20 s, as the other chat clauses do. `ChatSession` was not at fault: `stopping` is set synchronously, before any later `send`.
- The contract clause on a chat running while a background task is in flight failed on a loaded machine: its waits gave the chat process 5 s to start through a login shell and finish its turn, where it was heard from after 4 s; they now wait 20 s, as the other chat clauses do.
- Asking Regent to retry or cancel a CI job works with proactive mode off: `ci_job` shows its card on your own request in the popup or on Slack, and runs on Allow, whatever the mode.
- Apiary's memory notes about an open Slack task's work (memory running short while one of the task's sessions is among the heaviest, Apiary restarted after a crash while a task drove a session, a task's resident restarted after a kill) let Regent resume and stop that task's sessions again with proactive mode off; other notes stay held to the proactive rules, and the session titles a pressure note names are fenced as untrusted text.
- On Slack, `off today`, `back`, `pause 2h`, `brief` and `goals` answer "Proactive mode is off." while it is off, instead of acting or staying silent.
- Regent suggests a rule only for CI retries and cancels on one project, and counts only approvals whose action ran.
- Proactive mode's clock keeps running when a routine's run cannot be recorded: the error is logged, check-backs still fire, and the routine is tried again on the next tick.
- Regent can use its tools when Node.js is on your login shell's PATH but not on the PATH Claude Code runs hooks with: Apiary asks the login shell where `node` is and runs Regent's tool guard (and an investigation's) on that path. With no Node.js found, Regent's popup says "Regent's tool guard needs Node.js on your login shell's PATH" and it runs no check-ins, proactive wakes or Slack tasks until it is found, instead of starting and refusing every tool.
- Settings → Regent's rules list shows a rule change at once in every window: a deleted rule goes, a suggestion accepted in the popup appears as a rule, and rules kept from your history, an undo that sets a rule back to asking and Slack's `off today` show without reopening Settings.
- A hand-edited or partial `proactive` in settings.json is checked when Apiary starts: each missing or malformed field takes its default, so proactive mode reads as off and shadow mode as on unless the file says otherwise in the right form.

### Security

- A turn Regent starts on its own stays held to the proactive rules while any of its messages is still unanswered, even when you write in between, and an unanswered note or check-in holds your turn to its own rules the same way. A message counts as answered only once Claude Code has taken it in and finished that turn (residents now start with `--replay-user-messages`), so a turn Regent opens by itself neither frees nor holds anything, and your own turns are never held back by a message already answered. If you press Stop while one of Regent's messages is still waiting and Claude Code drops it, only your next turn is held; the one after is yours again.
- A proactive action whose check before acting failed frees its place under the limits and reports "Could not act", and Regent learns only from approved actions that actually ran, never from ones a limit refused or that failed.
- Withdrawing proactive consent while a routine's turn is running no longer lets a routine woken afterwards start investigations as if it were the only turn.
- Withdrawing the Proactive Regent consent stops a turn already running from writing, through an act group, a learned rule or a routine; a rule scoped to a schedule allows nothing on its own; a missing turn file denies every tool.
- In a turn Regent starts on its own, `gitlab_read` needs the GitLab watching consent, and `slack_post` and `finish_task` are refused (its Slack messages go through offers and the brief).

- An optional GitLab token for reads: when you set one (make it read-only), Regent's GitLab lookups and the `glab` calls in its shells use it instead of your login. A `git push` still uses your own git credentials. It is kept sealed by the keychain and never shown to a window (`proactiveSetAgentToken`).
- An investigation Regent starts with its `start_session` tool is the same read-only investigation an approved offer starts: marked before its claude launches (file-editing tools denied, prompts never skipped, the shell guard and the read-only token), never a plain session in its place, and its slot is free again when it ends. In a git repository an investigation runs in a new worktree, so its shell cannot change your checkout; in any other folder it runs there and its report says so.
- A yes is spent only while it holds: an approval given while proactive mode is off or in shadow mode is settled at once ("Shadow mode: would have run …", "Proactive mode is off: not run."), an offer still approved when Apiary starts is settled as "Not run: Apiary restarted.", and an approval past its offer's expiry no longer lets a write through.
- Session and resident words fenced for Regent can no longer close the fence early: every `>` in them becomes `›`.

## [1.108.35] - 2026-12-12

### Changed

- The resident service's start-or-stop decision and its timers moved into a module of their own (`residentLifecycle.ts`), with unit tests of their own; no behaviour changes. The service had 7 characters left under the code-size limit and now has 779.

## [1.108.34] - 2026-12-12

### Changed

- Every file and folder Apiary keeps in its data folder is listed in `docs/environment.md`, and a check keeps it so: the remote-access files, `slack.json`, Slack's attachments and the playbooks' per-session configs were missing. Slack's attachment folder is now built with the other data paths, so the check sees it.

## [1.108.33] - 2026-12-12

### Added

- An architecture drift report for 1.104.0 to 1.108.32 (`docs/reviews/2026-12-12-drift.md`): the checked rules held, the three classes from the last report now have checks, and one class remains: a userData file missing from `docs/environment.md`.

## [1.108.32] - 2026-12-12

### Fixed

- A `!N` or `#N` link in a pane's title no longer shows the browser's own tooltip with its URL, which sat over the reference card.

## [1.108.31] - 2026-12-12

### Fixed

- A chat message sent while the chat is being stopped is refused with "This chat has stopped" instead of being written to a claude that has already stopped reading and lost. A message held by Send now is not written during a stop either.

## [1.108.30] - 2026-12-12

### Changed

- A test now turns a resident off and straight back on through its setting while its claude is still
  stopping, and checks that a message sent then reaches the restarted claude.

## [1.108.29] - 2026-12-12

### Fixed

- A resident turned back on while it is still stopping from being turned off answers a message sent
  in that moment, instead of saying it was stopped before it could answer.

## [1.108.28] - 2026-12-12

### Fixed

- Clicking anywhere on a terminal's pane gives it the keyboard, including the part its text does not
  cover and the moment before a newly opened terminal has drawn its first screen; before, the
  keys typed after such a click went nowhere.

## [1.108.27] - 2026-12-12

### Fixed

- A message sent to a resident just as it is turned off, cleared, removed or Apiary quits no longer
  starts its claude again: the message says the resident stopped before it could answer, and a
  cleared resident does not pick its old conversation back up.

## [1.108.26] - 2026-12-12

### Fixed

- A message sent to a resident while it restarts (its settings just changed, say, then Check now)
  is answered by the restarted resident instead of being lost with the one that was stopping.

## [1.108.25] - 2026-12-12

### Fixed

- The terminal-screen worker no longer keeps a process alive on its own: it was let go of before
  Apiary started listening to it, and listening held it again.

## [1.108.24] - 2026-12-12

### Fixed

- A tab closed just before quitting no longer leaves a command its agent started running when that
  command ignores the polite stop signal: quit finishes the stop already under way.

## [1.108.23] - 2026-12-12

### Fixed

- The usage dashboard no longer drops a resumed or forked session's tokens and limit messages for one
  refresh when the session it was copied from is deleted or leaves the window at a month's turn.

## [1.108.22] - 2026-12-12

### Fixed

- A resident reading the end of a session no longer loses the message just before a very long line
  (such as a pasted image), and no longer skips a long message written in a non-Latin script that it
  read before.

## [1.108.21] - 2026-12-12

### Fixed

- Quitting Apiary now ends a command an agent left running even if it ignores the polite stop
  signal: the forced stop is sent before Apiary exits, where it used to be scheduled after.
- Stopping a terminal gives its program the full grace period after the hangup, counted from when
  the hangup is sent rather than from before Apiary recorded what the program had started.

## [1.108.20] - 2026-12-12

### Fixed

- A terminal restarted in the same tab (switching its account, a respawn) no longer briefly shows
  the previous program's screen and half-typed input to the activity indicator and the input check.

## [1.108.19] - 2026-12-12

### Fixed

- Terminal screens now really are emulated off the main thread in the built app. The screen worker
  was looked for in the wrong folder of the bundle, so every screen was still parsed on the main
  process, with no message saying so; it is now found, and a missing worker is logged.

## [1.108.18] - 2026-12-12

### Added

- The performance and resilience audit this release implements, in `docs/reviews/`.

## [1.108.17] - 2026-12-12

### Changed

- The stress benchmark's chat scenario now times the app's own line reader, and its orphan scenario
  kills a Claude terminal, an isolated chat and a plain shell, so it shows what an agent's kill ends
  and that a user's detached job survives.

## [1.108.16] - 2026-12-12

### Changed

- Comments added by the performance and resilience work were trimmed to the facts the code cannot
  say.

## [1.108.15] - 2026-12-12

### Fixed

- Stopping a chat, a resident or a Claude terminal now also ends the commands its agent started
  (test runs, dev servers, background shells), which Claude Code runs in sessions of their own and
  which used to keep running with no owner. In a plain shell terminal only what a `claude` run there
  started is ended: jobs you left running yourself (`nohup`, `setsid`, `disown`) keep running after
  the tab closes or Apiary quits, as in any terminal app. Programs Apiary opened on purpose, such as
  VS Code, are left alone. On Linux, Apiary logs at start any scope left by an earlier run, with its
  age, process count and memory, and leaves it running.

## [1.108.14] - 2026-12-12

### Changed

- The main-process stress benchmark now runs as main does, as ESM with the screen worker beside it,
  so it measures the worker and not the in-process fallback. It also records main's own event-loop
  utilisation, since process CPU counts the worker's thread too, and reads the usage totals in
  their incremental form.

## [1.108.13] - 2026-12-12

### Changed

- Terminal screens are now read on a background thread, so many busy terminals catching up at once
  no longer hold up typing in every window. Twenty terminals catching up used to stall Apiary for up
  to 370 ms; now it is about 6 ms. If the background thread cannot run, Apiary reads the screens as
  before and notes it in its log.

## [1.108.12] - 2026-12-12

### Fixed

- Indexing a long conversation for search no longer holds Apiary's main thread for one long
  stretch: it is written one piece at a time, so typing and window input stay responsive while the
  index builds.

## [1.108.11] - 2026-12-12

### Fixed

- A resident reading a session no longer loads the whole transcript into memory: it reads the end of
  the file in steps, or makes one pass keeping only the best matches, so a huge session costs a few
  megabytes instead of growing with the file.

## [1.108.10] - 2026-12-12

### Fixed

- Two panes on the same folder or worktree now share one git status check instead of running it
  twice, which cuts the background git work when several panes are open.

## [1.108.9] - 2026-12-12

### Fixed

- The Claude usage meter no longer re-reads whole transcripts on every refresh: it reads only what
  each session appended since the last refresh and keeps daily totals instead of every message, so a
  large library costs far less CPU and memory.

## [1.108.8] - 2026-12-12

### Fixed

- A session Claude writes to without pause now refreshes in the sidebar at least every 3 seconds,
  instead of only after it goes quiet.

## [1.108.7] - 2026-12-12

### Fixed

- Remote access no longer lets a slow connection pile up chat updates: while the link is backed up,
  only the latest update per session is kept and sent when it clears, and a connection more than
  32 MB behind is closed so the client reconnects.

## [1.108.6] - 2026-12-12

### Changed

- Busy terminals send their output to the window in 8 ms batches instead of in every small read, so
  several terminals printing at once load Apiary far less. The first output after a quiet moment,
  such as a typed key, still appears at once.

## [1.108.5] - 2026-12-12

### Fixed

- A very long line of chat-mode output, such as a pasted image, no longer slows the chat down while
  it arrives: each piece is searched once instead of the whole line again on every piece.

## [1.108.4] - 2026-12-12

### Added

- A repeatable main-process stress benchmark (`node scripts/bench/mainStress.mjs <scenario|all>
  [smoke]`). It measures transcript reads, search, usage totals, terminal output, descriptors,
  orphaned processes, the watcher and chat line buffering against a throwaway library, so a
  performance change can be compared before and after.

## [1.108.3] - 2026-12-12

### Fixed

- The code-size guard test no longer times out on a busy machine: like the other tests that read
  every source file, it has a 60-second limit.

## [1.108.2] - 2026-12-12

### Fixed

- Apiary now watches its own memory use. The memory log shows how much the main process and each
  window use, and Regent is warned before the main process nears its memory limit, instead of
  Apiary crashing with no notice.

## [1.108.1] - 2026-12-12

### Fixed

- When a window's renderer process crashes or is killed, Apiary now frees that window's terminals
  and chats at once, so a terminal no longer stays paused waiting for a window that is gone, and
  reloads the window. A window reloads at most once a minute, and not at all when its renderer
  exits normally.

## [1.108.0] - 2026-12-12

### Fixed

- On macOS, a terminal that has ended no longer keeps its pseudo-terminal open until Apiary quits.
  node-pty 1.1.0 held three descriptors per terminal, the terminal device among them, and macOS allows
  511 terminals for the whole Mac, so a long Apiary run could leave every app unable to open a new
  terminal. node-pty is now 1.2.0-beta.19, the first release without the leak (no stable 1.2 yet).

## [1.107.18] - 2026-12-12

### Fixed

- The working-tab test waits for main to report a newly opened chat tab instead of reading the window's
  default before main answers; on a slow machine main answered first and the nightly slow run failed (#64).

## [1.107.17] - 2026-12-12

### Changed

- The agent instructions match the repository again: the `correct`, `agent-orchestration` and
  `architecture-drift` skills and `AGENTS.md` no longer tell agents to grow the lint baselines (they are
  empty, and a test keeps them so), skills name root `CLAUDE.md` sections that exist, `tests/CLAUDE.md`
  says where the full e2e suite runs, `src/renderer/CLAUDE.md` points at `styles/00-tokens.css`, and
  nested files state current facts instead of what changed.

## [1.107.16] - 2026-12-11

### Fixed

- Starting a session no longer waits on a git lookup when no playbook could apply: 1.107.0 asked git for the folder's
  project before every start, which on a busy machine held a new session's tab back for seconds. New sessions also
  start in the order they were asked for, so two started quickly never finish the wrong way round.

## [1.107.15] - 2026-12-11

### Changed

- The comment-trim pass over the source added since its last run (two narrating comments removed; no code changed).

## [1.107.14] - 2026-12-11

### Fixed

- The reference card's placement helper has a name of its own (the duplicate-symbols check refused 1.107.13's).

## [1.107.13] - 2026-12-11

### Fixed

- A reference's copy button sits just above the reference again, where it covers no other reference on the line
  (beside it, it covered the next one in "!2113; #404"), and the reference's card now opens clear of the button
  instead of over it.

## [1.107.12] - 2026-12-11

### Added

- References qualified by their project (`group/project!12`) link wherever Apiary knows your GitLab: in Regent's chat, your own residents' chats, and sessions in folders with no repository. Plain `!12` and `#5` still link only where the project is known. A resident kind you define (`kind.json`) can mark a text option `"linksReferences": true` to link plain references to the project it names, like the MR desk.

## [1.107.11] - 2026-12-11

### Fixed

- A reference Claude wrote as a markdown link (`[!1744](…)`) has its copy button in every chat: Regent's, your own residents', and a session whose folder has no repository, not only chats that know a project.

## [1.107.10] - 2026-12-11

### Fixed

- The copy button is also on a reference Claude wrote as a markdown link (`[!1744](…)`), as the MR desk's answers do,
  not only on references Apiary links in plain text.

## [1.107.9] - 2026-12-11

### Fixed

- A reference's copy button sits just after the reference on its own line, so the reference's card, which opens
  above the reference near the bottom of a chat, no longer covers it.

## [1.107.8] - 2026-12-11

### Added

- Playbooks: drag a playbook by its handle, or press Alt+Up/Down, to put them in the order you work in. Sessions, the agent and the Playbooks button list them in that order.

## [1.107.7] - 2026-12-11

### Added

- Playbooks: default projects. A playbook with no projects of its own applies in them, so a new one needs only a name, a moment and its words. Playbooks saved with no project start working once a default is set, and one that applies nowhere says so on its card. A project path typed but not added is kept on save.

## [1.107.6] - 2026-12-11

### Added

- Playbooks button: a pencil on each playbook opens it in Settings, ready to edit.

## [1.107.5] - 2026-12-11

### Added

- Playbooks button: "Refresh playbooks" reads them again, picking up new or changed ones. A session that started before it had playbooks says they apply after a restart and offers only Refresh.

## [1.107.4] - 2026-12-11

### Fixed

- Settings: Save also saves what you were in the middle of in a section, such as a new or edited playbook, an account name, a Slack token, or a resident's or pet's name. If it cannot be saved, the dialog stays open on that section and says why. Cancel, Escape or closing asks before throwing those changes away, and switching sections keeps them.

## [1.107.3] - 2026-12-11

### Added

- A resident with an update has **Show the update** as the first item of its right-click menu, with the update's first line under it so you can read it without opening anything. Clicking it, or the "New update" / "1 update for you" words on the badge, opens the chat at that message and highlights it for a moment; for Scout's comments for you, it lists them at once ("What's for me").

## [1.107.2] - 2026-12-11

### Fixed

- Ticket and MR references in Scout's chat (`#3301`, `!1830`, `group/project#12`) are links to its GitLab project, as they already were in the MR desk's chat.

## [1.107.1] - 2026-12-11

### Added

- A small copy button appears just above a ticket or merge request reference in a message (`#2592`, `!1830`,
  `group/project#12`) when you hover or tab to it, and copies the reference as written, so you no longer have to
  highlight it. The reference's hover card also has a "Copy link" button that copies its web address.

## [1.107.0] - 2026-12-10

### Added

- Playbooks: ways you want certain work done, word for word, kept in Settings → Playbooks instead of pasted into
  each session. Each has a name, the moment it is for ("After I add human reviewers to the MR"), its instructions with
  `{{fill-ins}}` (`{{runner: nuwan-runner}}` gives a default), a mode ("Follow it and say so" or "Ask me first") and
  the GitLab projects it applies to. A session Apiary starts in one of those projects can see them; when its work
  reaches a playbook's moment it asks to follow it, and you get a form with the fill-ins filled in with what you gave
  last time. The terminal draws the form; a chat shows it as a card. A "Following …" row in the chat and the
  transcript shows what it followed and with which values, says when the playbook was edited since (with "Send the
  new version"), and stays visible with tool calls hidden. A Playbooks button next to the model button lists the
  project's playbooks, pauses them in that session, and starts one now. Settings shows how often each was followed.
  A session that was running before its project's first playbook gets them after a restart.
- A chat shows any MCP server's form request (an elicitation) as a card, and answers it.
- The live Claude Code check covers the playbook form in the terminal and in a chat.

### Security

- Each session gets its own token for the playbooks server, scoped to its project, kept in a 0600 file (never on the
  command line) and revoked when the session's `claude` exits. The server listens on 127.0.0.1 only.

## [1.106.1] - 2026-12-10

### Fixed

- The UI audit covers the model button of a session running in its terminal, with its menu open, in every theme.

## [1.106.0] - 2026-12-10

### Added

- A live check of Apiary against the installed Claude Code: `npm run test:claude-compat` drives the real `claude` on
  Haiku (a few cents) through what Claude Code changed under Apiary in 2.1.340 and 2.1.341 while every recorded test
  still passed: a foreground agent's result, a message the chat box pastes into an idle or busy terminal, background
  shells and agents, and the model a reply ran on. It records the version it passed on, and `npm run release --
  --check` fails while the installed Claude Code is another version. On the code before 1.105.2 it fails on the
  foreground agent and both pastes; it passes on 2.1.341 now.

## [1.105.5] - 2026-12-10

### Fixed

- While a session runs in its terminal, the chat's model button shows the model and effort that terminal runs on
  (read from the session file's latest reply, "Opus 5.5 · High"), not a model picked for a chat that has not started.
- A chat that takes a session over from its terminal keeps the terminal's model and effort, unless another was
  picked in the box. It started on Claude Code's default model before, so the model could change underneath you.
  A model picked while the terminal runs applies when the next message moves the session into the chat.

## [1.105.4] - 2026-12-10

### Fixed

- Claude Code's heads-up notes show in the chat again. Claude Code 2.1.341 draws "Heads up · …" without the ✦ that
  Apiary looked for, so a note waiting in the terminal never reached the chat. A note now counts whether or not a
  symbol leads it, as long as its numbered answers follow it; a reply of Claude's that starts "Heads up · " still
  does not count.

## [1.105.3] - 2026-12-10

### Fixed

- A pasted message shows as the text that was sent, not wrapped in `<pasted_content id="…">` tags, and a message
  sent from the chat box while Claude worked in its terminal leaves its "Queued in the terminal" row once Claude
  takes it in. Claude Code 2.1.341 writes a paste wrapped in those tags, so the chat showed them and the queued copy
  never matched its delivered one and stayed on screen. A session that began with a paste is titled by what was
  pasted. Read from the real session file.

## [1.105.2] - 2026-12-10

### Fixed

- A chat no longer lists agents that ran in the foreground as background tasks running forever. Since Claude Code
  2.1.340 a finished agent's result ends with its `agentId`, which Apiary took for a background launch, so every
  agent a session ever ran stayed in the list (141 hours in one case) and its Stop button had nothing to stop. Only
  a result that says the agent was launched in the background starts a task now. Checked against the real session
  file.

## [1.105.1] - 2026-12-10

### Fixed

- The Linux pty flow-control test waits up to 10 s for the shell's reply instead of 3 s: on a 2-core CI runner during
  the coverage run the reply came later than that once, failing CI for 1.105.0 with the typed text already echoed.

## [1.105.0] - 2026-12-10

### Added

- Files you attach to a Slack message (a screenshot, a log, a PDF, any kind) now reach Regent. Apiary downloads each
  with the bot token, only from `files.slack.com`, into a private `slack-files` folder in its data (one folder per
  thread, removed a week after its last file, purged with Slack messages in Settings → Privacy) and tells Regent each
  path, so its claude can open the file; an image shows as a picture. A file over 50 MB, one Slack offers no
  download for, or one Slack refuses is listed with the reason. A message that is only a file (`file_share`) counts too.
- The Slack app manifest asks for `files:read`. An app made before needs that scope added under OAuth & Permissions
  and a reinstall; until then Regent is told the scope is missing.

## [1.104.17] - 2026-12-10

### Fixed

- `copyRepoSet` takes its key names from the template, not from the `remote` argument, so the test
  files that use it typecheck (1.104.16 failed `npm run typecheck`).

## [1.104.16] - 2026-12-10

### Changed

- `tests/integration/branchOps.test.ts` builds its repositories once and copies them per test
  (`copyRepoSet` in `tests/fixtures/gitRepo.ts`) instead of re-running `init`, pushes and clones
  for every test: 33 s to about 21 s alone, the same 50 tests and assertions.

## [1.104.15] - 2026-12-10

### Fixed

- Component coverage works in an agent worktree. Its `node_modules` is a link to the main
  checkout's, outside the worktree, and Vite refused to serve `@vitest/coverage-v8/browser` from
  there, so every file failed and coverage read 0%. The link's real path is now allowed.

## [1.104.14] - 2026-12-09

### Fixed

- The import dialog's scrollbar e2e test waits for the list to stop moving before it aims at the
  arrow buttons: the groups arrive after the dialog shows and the centred dialog shifts, so a box
  read early put the click beside the arrow on a loaded machine (it failed the 1.104.13 tag push).

## [1.104.13] - 2026-12-09

### Fixed

- The pin menu component test right-clicks the pinned row through a locator instead of an element
  read once, which a re-render could replace on a loaded machine (one failure in a full run).

## [1.104.12] - 2026-12-09

### Fixed

- The nightly and Dependabot e2e runs use the `macos-26` runner, as the release does. Their
  `macos-latest` leg was never given a runner on two nights in a row and was cancelled unstarted.

## [1.104.11] - 2026-12-09

### Changed

- The integration tests no longer run the MR Desk's and Scout's Python test suites a second time:
  `npm run lint:residents` (in `npm run lint`, so CI's lint job, pre-push and the Stop hook) runs
  the same command on the same folders. About 18 s off the integration run.

## [1.104.10] - 2026-12-09

### Changed

- Two pet tests (`tests/component/petLayer.test.tsx`) start the pet a short walk from the working
  pane instead of across the window, so a remark comes in about 4 s rather than 16 s; every
  assertion is unchanged.
- `relaunchApiaryClosingEachWindow` (`tests/e2e/helpers.ts`) pauses only between window closes,
  not after the last one, which keeps its record however long the quit takes; the two
  restore-window specs that close windows seconds apart each wait 4.5 s less.

## [1.104.9] - 2026-12-09

### Fixed

- The pipeline hover card's set of finished statuses has a name of its own
  (`PIPELINE_ENDED_STATUSES`), so it no longer shares one with chat's ended statuses and the
  duplicate-helper check passes again.

## [1.104.8] - 2026-12-09

### Fixed

- A pipeline's hover card no longer says "Running for" a failed, canceled, skipped or passed
  pipeline that GitLab reports with a duration but no finish time; it says how long it took.

## [1.104.7] - 2026-12-09

### Changed

- Memory resilience has its row in the contributor map (`CLAUDE.md`) and a decision record, ADR-0025 (each long-lived child runs in its own systemd scope). The map check now also wants every subsystem factory (`src/main/app/<name>Container.ts`) and every architecture doc named there; four containers and the Slack desk doc were missing and are now named.

## [1.104.6] - 2026-12-09

### Fixed

- The MR Desk's and Scout's own working hours (`active_hours`, used when `mra` or `tka` runs outside Apiary) now handle a window past midnight the way a resident's schedule in Apiary does: 22:00 to 02:00 on Friday covers Friday night into Saturday morning. Before, such a window was never active. A test now checks both programs against Apiary's schedule every half hour of a week.

## [1.104.5] - 2026-12-09

### Changed

- The bundled resident programs' Python tests (the MR Desk's `mra`, Scout's `tka`, 271 cases) now run in `npm run lint` as `lint:residents` (`scripts/test-residents.mjs`), so CI's lint job, the pre-push hook and the agents' Stop hook run them. Nothing ran them before, and eight fixes in 1.99 to 1.102 went to that code.

## [1.104.4] - 2026-12-09

### Changed

- A commit's footer lines may be longer than 100 characters. The Stop hooks ask for a one-line reason trailer (`No-Red-Test-Reason: <why>`), commitlint refused one past 100 characters, and git reads no reason at all from a trailer wrapped onto a second line, so agents were refused either way. The header limit (150) stays.

## [1.104.3] - 2026-12-09

### Changed

- `npm run lint:md` (`scripts/check-doc-refs.mjs`) says when a path a doc names exists but is a new file git does not track yet, and to `git add` it, instead of calling it a stale reference. It reads tracked files only, and three agent runs took a new test or source file they had just written for a missing one.

## [1.104.2] - 2026-12-09

### Added

- An architecture drift report for 1.90.0 to 1.104.0 (`docs/reviews/2026-12-09-drift.md`). The
  checked rules held: lint debt 0, allowlists and `eslint-disable`s unchanged, casts in proportion.
  Three things that no check covers broke twice:
  - The vendored resident programs (mra, and tka for Scout) have Python tests that no gate runs,
    and helpers copied between them.
  - Two parsers of claude's output shipped before the real output was measured.
  - Memory resilience has no map row and no ADR.

## [1.104.1] - 2026-12-09

### Changed

- Source comments added since the last trim are cut to the ones that carry a fact: narration over two desk interfaces and the quick-action host, a duplicated isolation note in the residents container, and a "now" in the memory desk's summary.

## [1.104.0] - 2026-12-09

### Added

- Up and Down in a resident's message box go back through what you sent it, as in a session's message box: Up on the first line recalls the previous message, Down on the last line comes forward, and past the newest your draft comes back. Messages you sent from Slack count; quick actions and notes do not.
- A pipeline number in a message is a link when the sentence calls it a pipeline ("MR pipeline 3172405588", "pipelines 3172495094 and 3172482588"), in a GitLab project. It opens the pipeline and shows its hover card, like a pipeline URL.

### Fixed

- `!1880`, `#12` and pipeline numbers are links again in a session whose folder is not a repository or has been deleted, such as a scratch folder a resident made. Apiary now takes the project from the merge request, issue and pipeline URLs the session itself links to most. Each MR in a session's title, such as "!1879 !1880 !1881 !1882 Nightly pipeline issues", is then its own link.
- The MR Desk can no longer post a finding on an MR other than the one it is numbered under. `mra draft add --finding 2.1` refuses any MR but number 2 in the list the user last saw, and the desk's instructions now say to draft every named finding that way, and to ask before moving a finding to another MR. Before, "post 2.1" put a finding from !1397 on !1394.

## [1.103.0] - 2026-12-09

### Added

- One agent running out of memory no longer takes all of Apiary with it. On Linux, each terminal, chat and resident now runs in a systemd scope of its own. Before, systemd-oomd killed Apiary's single scope, and with it every claude session, when memory ran short. Now it takes only the process using the memory. Apiary checks at startup that the system supports this and starts children as before when it does not, for example on macOS or over SSH without a user session. Children also get a higher OOM score than Apiary, so the kernel's own killer takes an agent first.
- Apiary tells you, and Regent, when a process was killed from outside. A killed chat's error says it was killed for memory, or from outside Apiary, and that sending a message resumes it.
  - A killed resident restarts 3 seconds later on its own session, with a note saying what was lost. After 3 kills in 30 minutes it stays stopped, and its badge says why.
  - Regent gets an `[Apiary memory]` note when a chat, terminal or other resident is killed, and when Apiary itself was killed last time.
  - When Regent itself is killed too often, Apiary posts that in every open Slack task thread.
- Apiary warns Regent before memory runs out. Every minute, and every 10 seconds while memory is short, it reads the same memory-pressure figure systemd-oomd acts on. At 20% it tells Regent the heaviest processes, at most once every 10 minutes, so Regent can stop work before the system kills anything. The diagnostic log records a memory sample under the scope `memory`.
- Regent's instructions now say to run heavy work in sessions of its own rather than in its own subagents, so a memory kill takes that session and not Regent.

### Fixed

- Two component tests no longer fail on a slow machine (#63). The background-tasks test took its tasks' start times when the file loaded, so the earlier tests' time counted toward a task's elapsed time. The themes test hovered a card before the closing rename field moved the grid, so the delete button was hidden again by the time it was clicked.

## [1.102.16] - 2026-12-09

### Fixed

- Regent's Slack bridge now sees your reply in an old thread. A finished task is forgotten a week after it started, and a reply in a thread with no task was never read, so a question in the thread of a task from two weeks ago got no eyes and no answer. Now each poll also reads new replies in threads without a task: your reply opens the task again when the thread is yours or Regent's, or when it tags @regent in any thread. Each poll reads the newest 200 top-level messages, up from 100, so older threads stay within reach.

## [1.102.15] - 2026-12-08

### Fixed

- Searching the sidebar matches a folder's path only where the path holds what you typed as one run of characters, in any case. It used to match when the letters appeared anywhere in the path in order, so a long path could match words it does not contain. On macOS CI, a random temp folder name held "c…s…v" and "e…m…p…t…y", every session matched "CSV", and the search e2e test failed now and then on macOS only. Titles, folder names and branches still match loosely.

## [1.102.14] - 2026-12-08

### Security

- The build-time tar, minimatch and glob advisory allowances are reviewed again by 2027-01-09. Upstream still has no fix we can take: electron-builder 26.18 and node-gyp 13.1 still require tar 7, and electron-builder still pins @electron/asar 3 with its old glob and minimatch.

## [1.102.13] - 2026-12-08

### Security

- Two new tar advisories (GHSA-5qxq-cgm8-6j7r, GHSA-343g-5v7x-x325) are allowed with the other tar 7 advisories (#62): tar is only in the build tools (electron-builder 26.18 and node-gyp 13.1 still require tar 7), the app ships none, and the fix, tar 8, breaks node-gyp.

## [1.102.12] - 2026-12-08

### Fixed

- The MR desk's `approve_mr` on an MR you have already approved now answers that it is approved. Before, it asked GitLab to approve again, and GitLab refused, because it counts one approval per person and some projects keep approvals across pushes. `mra approve` then crashed with a Python traceback, so "re-approve !1535 after a push" failed every time.
- Every `mra` command reports a GitLab failure or refusal as its `{"error", "cause"}` JSON. `approve` was the one command without that handling, so its failures came out as tracebacks.
- A failed approve or MR action that is too long to show keeps its end, not its start, and the end is where a traceback names the error. The resident saw only "Traceback (most recent call last): File …" and could not say why it failed.

## [1.102.11] - 2026-12-07

### Changed

- The test of a terminal that stops drawing runs its watchdog on a 300 ms stall (`terminalStallMs`, a test seam) instead of the real 4 s. Two 4 s waits made it take 9 s of its 15 s limit, and the 1.102.10 release run timed out on it, so 1.102.10 was tagged but never published.

## [1.102.10] - 2026-12-07 (tagged, not published: its release run timed out on a test)

### Fixed

- The nightly clock run leaves file times real (`NO_FAKE_STAT=1`). libfaketime 0.9.13 fakes the times Python reads back with `stat()` but not the times it sets, so a file dated two days ago read back weeks in the future and tka's retention test kept it. Node reads file times with a system call libfaketime does not see, so real file times are what it always had.
- The nightly clock's clean run closes every open nightly-clock issue, not only the first it finds.

## [1.102.9] - 2026-12-07

### Fixed

- The nightly clock run builds libfaketime 0.9.13 from its checksummed release instead of Ubuntu's 0.9.10, and fakes every clock again (#59). 0.9.10 mishandles waits across the real and faked clocks: faking all of them, a Node worker froze now and then; faking only the wall clock (1.102.7), Python's `subprocess` slept for an invalid time.
- The nightly clock issue closes only when every entry of a run passes; one entry's success closed it while another had failed.
- CI fetches the Electron binary right after `npm ci`: Electron 45.5 no longer does it on install, so a test fetched it mid-run.

## [1.102.8] - 2026-12-07

### Changed

- Comments added since the last trim say what still holds: history and a name restated are gone (trim-comments, four comments).

## [1.102.7] - 2026-12-07

### Fixed

- The nightly clock run (UTC at 23:57 on 31 December) no longer hangs now and then until it is cancelled (#59). It fakes only the wall clock (`FAKETIME_DONT_FAKE_MONOTONIC=1`): Ubuntu's libfaketime 0.9.10 also faked the monotonic clock Node times its event loop and worker threads on, and twice in 26 runs a test worker froze for good.

## [1.102.6] - 2026-12-07

### Changed

- **Dependencies.** @commitlint/cli 21.3.0, @commitlint/config-conventional 21.3.0,
  @eslint-react/eslint-plugin 5.30.7, @types/react 19.3.3, @vitest/browser 5.1.2,
  @vitest/browser-playwright 5.1.2, @vitest/coverage-v8 5.1.2, electron 45.5.0, eslint 10.16.0, knip
  6.49.0, lint-staged 17.6.3, marked 18.3.0, typescript-eslint 8.74.0 and vitest 5.1.2.

## [1.102.5] - 2026-12-07

### Changed

- The e2e tests that click a link Apiary opens in the browser no longer use Playwright's deprecated `noWaitAfter`; they click with the raw mouse, which waits for no navigation. typescript-eslint 8.74 (Dependabot #60) reports the deprecated option.

## [1.102.4] - 2026-12-07

### Fixed

- On Linux, panes no longer shift sideways while a resident wants your attention. A resident's
  pulse ring grows out past the bottom of the window, which made the whole page 2 px taller than
  the window, so a page scrollbar appeared and disappeared with every pulse. The window now never
  scrolls, whatever is drawn past its edge.
- A question Claude asks in a session running in its terminal now shows in the chat. Claude Code
  writes the question to the session file only once it is answered, so the chat showed nothing
  while the terminal waited. The chat now reads the question off the terminal screen and shows
  it over the message box, with its options and an Answer in the terminal button.
- Questions and their answers stay in the chat when tool calls are hidden. They were hidden along
  with the tool calls. Each answered question now shows the answer you picked.
- The summary Claude Code writes when it compacts a conversation is one folded row, "Summary of
  the earlier conversation", instead of pages of text drawn as your message. It is also no longer
  taken as a session's first prompt.

## [1.102.3] - 2026-12-05

### Security

- minimatch is updated to 11.0.10, fixing GHSA-3924-r96c-gp9w (#58). Two new advisories in build
  tooling have no usable fix yet and are allowed until 2026-12-09: tar GHSA-9239-v992-p74f (fixed
  only in tar 8, which breaks node-gyp) and glob GHSA-c6wh-w8c3-cv3g (fixed only in glob 14, which
  electron-builder's pinned @electron/asar 3 cannot use). Neither is in the shipped app.

## [1.102.2] - 2026-12-05

### Fixed

- Scout now syncs on every check when "Check every" is set to an hour. A cycle could start a moment
  before a full hour had passed since the last sync, find nothing due and skip it, so syncs and
  judging ran every 2 hours instead. A check now counts as due up to 5 minutes early.

## [1.102.1] - 2026-12-04

### Fixed

- Scout's daily clean-up no longer deletes the old comments of tickets that are still open. The
  next sync read them again and stored them as new, so Scout's comment count swung up and down and
  its sync reported old comments as new. They never reached your highlights. An open ticket's
  comments now stay while it is open, as the ticket itself does; those of closed tickets still go
  after the retention period.

## [1.102.0] - 2026-12-04

### Added

- **Pause judging at weekly usage**, a setting on Scout's card (default 80%). While your Claude
  weekly usage is at or above it, Scout stops judging tickets and checking old bugs, the parts that
  use the most. It still syncs tickets and sorts new comments, and judging carries on once usage
  drops. Set 0 to never pause. It needs the Claude usage item in the status bar, which is where
  Apiary learns your weekly usage; without it nothing pauses.

## [1.101.4] - 2026-12-04

### Fixed

- A Scout cycle no longer stops before judging when no ticket sync is due. It ended as soon as
  `tka poll` found nothing to sync, so running Scout by hand straight after a scheduled cycle, or
  after raising **Tickets judged per cycle**, judged nothing until the next hourly sync. While
  unjudged tickets wait and the cycle's budget has room, the cycle now goes on to judge them.

## [1.101.3] - 2026-12-04

### Changed

- When a Scout list is empty, Scout says why instead of "Nothing in ready matches.". For example:
  "No ticket is ready to pick up right now. 16 of 830 open tickets are judged so far; the rest are
  judged a batch at a time each cycle, so this list fills in as they are." It also names the lists
  that do have tickets (waiting on clarification, dropped work, and so on).

## [1.101.2] - 2026-12-04

### Fixed

- Scout no longer loses track of batches it handed out when the computer's clock and file times
  disagree. Whether a batch was still in flight was judged by its file's modification time, which
  comes from the filesystem, against the clock. With the two apart, every batch looked expired,
  so tickets out with a judging agent no longer counted against the cycle's budget. Each batch now
  records when it was handed out. Found by the nightly clock run, where Scout's test suite hung
  (#56).
- The nightly slow run's check that Scout's progress line stays inside its pill read the pill's
  corners while the status bar was still easing to its new height (#57).

## [1.101.1] - 2026-12-04

### Fixed

- The workspace no longer jiggles while a resident works. The status bar grew by 6 px whenever a
  resident was working or had something for you, and shrank back when it went idle. Scout does
  that many times a cycle, so everything above the bar moved up and down. On Linux a pane's
  scrollbar came and went with it and pushed the panes sideways. With a resident in it, the bar now
  keeps its pill's room all the time. A Compact bar with residents is that height; without
  residents it is unchanged.

## [1.101.0] - 2026-12-04

### Added

- Suggested next messages in chat, as in Claude Code's VS Code extension. After a turn, Claude
  Code guesses what you will ask next, and the empty message box shows it greyed. Press Tab to
  fill it in, then edit or send it. It goes as soon as you type or Claude starts working, and it
  never suggests a slash command or a shell command. Claude Code offers one from the second turn
  on, and not when its own setting for prompt suggestions is off.

## [1.100.2] - 2026-12-04

### Fixed

- A subagent resumed with a message (`SendMessage`) shows as running again, with its card in the
  background tasks, until it reports back. The fix in 1.94.0 only worked on test data: Claude Code
  writes the resume's result as a list of text blocks, which Apiary read as escaped JSON, so the
  resume was never seen. Checked against a real claude with a Haiku subagent started, finished and
  resumed. A hand-back that names the agent by the name it was given also ends it.
- The background tasks list no longer keeps agents that have finished. An agent Claude Code moved
  to the background on its own stayed listed as running long after it ended (24 minutes in one
  case), and its Stop button had nothing to stop. Apiary now drops a task when claude says its run
  ended, and when the agent's call says its report was delivered.
- A tool result made only of text shows as that text in the chat, not as JSON.

## [1.100.1] - 2026-12-04

### Changed

- Scout's compass keeps moving at rest, as Regent's wings and the MR desk's dipper do: the needle
  swings slowly back and forth, wide enough to see at badge size. When Scout has found something
  for you, the needle swings to north and then sways gently on it instead of standing still.

## [1.100.0] - 2026-12-04

### Changed

- The MR desk's update says what each merge request does. The line under "Ready to approve" /
  "Not ready to approve" is now "What it does:", two or three sentences on the MR's intent, written
  from its title, description and (when reviewed) its diff. "Waiting on" moves to the line after.

## [1.99.0] - 2026-12-04

### Added

- Scout numbers its sections and items (`2. Data-loss bugs`, `2.1 #2767 …`) instead of using
  bullets, so you can say "dismiss 2.1" or "tell me about 1.3". A number always means the list
  Scout showed you last. Scout refuses a number that is not in that list, and its reply names the
  ticket it acted on.
- A **Tickets judged per cycle** setting on Scout's card (default 16; the daily sweep judges four
  times as many). Raise it to work through a large backlog sooner, at the cost of more usage.

### Fixed

- Scout no longer reports a stopped judging round as a bug. `tka judge-batch` now says why it
  stopped (the cycle's judging budget is used up, or nothing is left) and how many tickets wait,
  and its `remaining` count is what the cycle can still hand out, not the whole backlog.
- Batches asked for side by side could hand out the same tickets twice. Hand-outs now take a
  lock, so each batch gets different tickets.

## [1.98.1] - 2026-12-03

### Security

- Allowed two more node-tar advisories (GHSA-xm6h-2993-3ch9, GHSA-9hmx-4f52-v64x) under the
  existing build-tools exception until 2026-12-09. tar 7 comes only from electron-builder and
  node-gyp at build time, nothing the app ships includes it, and the fix (tar 8) is not yet
  supported upstream.

## [1.98.0] - 2026-12-03

### Added

- The MR desk's card in Settings → Residents has an **Erase stored data** button, like Scout's.
  After you confirm, the MR desk forgets the merge requests it watches and its chat. Your drafts
  and comments on GitLab are untouched.
- "Export my Apiary data…" now includes what the MR desk keeps, as `residents/mr-desk/mra.json`.

### Changed

- The MR desk's stored data no longer grows without limit. A merge request it has not seen open
  for the days set in Settings → Privacy ("Keep Apiary's own data for") is forgotten, unless it
  has unpublished drafts. The list of To-Dos it has already reported is capped.

## [1.97.0] - 2026-12-03

### Added

- Scout's card in Settings → Residents has an **Erase stored data** button. After you confirm,
  Scout forgets every ticket, comment and judgment it keeps on this Mac, and its chat. Nothing in
  GitLab changes; the next check reads your tickets afresh.
- "Export my Apiary data…" (Settings → Privacy) now includes what Scout keeps, as
  `residents/scout/tka.json`.

### Changed

- Scout's stored data no longer grows without limit. Open tickets are kept while they are open.
  Closed tickets (with their comments and judgments), old comments, old highlights and old run
  records are removed after the days set in Settings → Privacy ("Keep Apiary's own data for"), and
  after 30 days at most.
- "Purge…" in Settings → Privacy, with resident data ticked, now also erases what Scout keeps. The
  item is renamed "Resident chats, notes and what they keep (MR desk drafts, Scout's tickets)".

### Fixed

- Scout's progress line stuck out past the rounded ends of its pill in the taller status bars. It
  now runs under the words only.

## [1.96.0] - 2026-12-03

### Added

- You can reorder the residents in the status bar. Right-click the bar (or a resident) and choose
  "Reorder residents". The badges then sit in a dashed group with a Done button: drag one onto the
  left or right half of another, or focus one and press the left or right arrow key. Each move is
  saved at once and applies in every window. Escape, a click outside or Done ends it.
- Scout shows how far its long steps have got. While it reads tickets or runs its sorting and
  judging helpers, the pill says the step, the count and roughly how long is left
  ("Reading watched tickets 128/412 · 7 min left"), and a line along its foot fills. The hover
  card says the same in words.

### Fixed

- The status bar listed the residents in the order Apiary first saw them, not the order of the
  `residents` setting.

## [1.95.0] - 2026-12-03

### Added

- **Scout**, a third resident (Settings → Residents → Add Scout). Scout watches your GitLab
  tickets and does two jobs:
  - It keeps a ranked list of tickets worth picking up next, each with the reason for its place.
  - It makes sure you don't miss a comment that matters. It watches tickets assigned to you,
    tickets you filed, tickets you commented on, and tickets where GitLab has a pending To-Do for
    you (a mention).
- A small model sorts each new comment on those tickets. Questions, decisions, answers and news
  for you stay highlighted on Scout's badge. Thanks and +1s are only counted. A highlight stays
  until you reply on the ticket, the ticket closes, or you tell Scout you've seen it.
- Scout is drawn as a compass in a honeycomb cell. The needle shows what it is doing:
  - at rest, it drifts;
  - while syncing tickets, it spins;
  - while it weighs tickets and comments, it sweeps back and forth;
  - when it has found comments for you, it locks on north and the north tick glows.

  With reduced motion, the needle stands still.
- Scout's settings card has the project, the local clone, your username and the leads whose
  tickets weigh more. Its right-click menu has "What's for me", "Top picks", "Mark updates read"
  and "Scout now".

### Changed

- The Privacy disclosure for scheduled resident checks now says they can send ticket text as
  well as merge request text.

## [1.94.0] - 2026-12-03

### Added

- Hovering a link to a GitLab pipeline or a GitHub Actions run (Claude's "pipeline 3141270415")
  opens a card like the issue and merge request card. It shows the status, the merge request or
  branch it ran for, the commit, who started it, when it finished and how long it took, the job
  counts, and which jobs failed and in which stage. Jobs allowed to fail are marked as such.

### Fixed

- A background agent that Claude restarted by sending it a message now shows as running in the
  chat's bottom line. Apiary had counted it as finished since its first run ended, so the chat
  said "done" while the agent worked.
- The unpublished-drafts count on the MR desk badge is drawn whole. The badge clips to its pill
  shape, and the room left around it for the counts never took effect because Chromium ignores a
  `calc()` there. The pill's rounded edge cut the count off.

## [1.93.2] - 2026-12-02

### Fixed

- The issue and merge request hover card said "Could not read it" even with `glab` installed and
  signed in. Apiary started from the Dock, Finder or a Linux launcher has the session's bare
  `PATH`, so a `glab` from Homebrew was not found. Every short-lived command Apiary runs now also
  looks in `/opt/homebrew/bin`, `/usr/local/bin`, Linuxbrew, `~/.local/bin` and `/snap/bin`, after
  the folders it already had. This fixes the `!N` merge request status and the GitLab MR session-bar
  item too, which had the same problem.

## [1.93.1] - 2026-12-02

### Security

- The audit gate allows the node-tar and minimatch advisories published today until 2026-12-09.
  Both packages are build tools inside electron-builder and node-gyp, and nothing the app ships
  includes them. Their fixes cannot be forced yet: tar 8 breaks node-gyp's native rebuild, and
  minimatch 11 changes which files electron-builder packs, so the packaged app no longer started.
  The gate fails again on that date, or as soon as either package reaches the shipped app. This is
  the first release with 1.93.0's changes.

## [1.93.0] - 2026-12-02 (not released: the audit stopped it; shipped in 1.93.1)

### Added

- Rest the pointer on an issue or merge request link (a `#12` or `!34` in a message, or a link
  Claude wrote) and a card shows what GitLab or GitHub says about it: state, title, the opening of
  the description, author, assignees, reviewers, branches, pipeline, milestone, labels and when it
  was last updated. Apiary reads it through `glab` or `gh`, which hold your sign-in; it never sees
  a token. The link no longer shows its address as a tooltip.
- "Open existing worktree…" in a git folder's "+" menu, and an "Open existing…" button in the New
  worktree dialog: a filterable list of the repository's worktrees the sidebar does not show yet
  (one made outside Apiary, or whose sessions are gone). Picking one lists it under its folder and
  starts Claude there. Typing the name of a worktree that already exists now offers to open it.

### Fixed

- The MCP card's Sign in seemed to do nothing when the list was scrolled down: the sign-in page
  link appeared at the top, out of sight. It now appears under the server's own row and scrolls
  into view, as does an error from that server's action. A sign-in that Claude Code answers with no
  page says so instead of nothing.

## [1.92.2] - 2026-12-01

### Fixed

- Copy with formatting on Linux: the copy now goes through the system clipboard from the main
  process. The browser's clipboard refused it there once the menu had taken focus, so a paste into
  Slack got the plain text copy-on-select had left, with every `#N` and `!N` link and the inline
  code lost.

## [1.92.1] - 2026-12-01

### Changed

- Dependencies: Electron 45.4.1, DOMPurify 3.5.0, marked 18.2.1 and 13 development tools on their
  latest minor and patch releases.

### Security

- `cross-spawn` 7.1.2 everywhere (GHSA-ghv9-86vm-4v8m, command injection when spawning batch files
  on Windows), pinned by an override since the build and lint tools that bring it in ask for 7.0.

## [1.92.0] - 2026-12-01

### Added

- **Rename… in a tab's right-click menu** opens the session's title for editing in the header.

### Fixed

- A long session title (a pasted message, say) is no longer spread across the header in columns
  around its `#` and `!` links: it reads as one title of at most two lines, its rename button in
  reach, with the whole title in the tooltip.

## [1.91.4] - 2026-11-27

### Added

- Slack: a reply you write in a task's thread now gets its own :eyes: when Apiary takes it, like a
  new message does.
- Slack: once Apiary has posted the answer to a message, or its task is done, that message's :eyes:
  turn into a :white_check_mark:, so you can see it was acted on. An approval card is a question,
  not an answer, and leaves the :eyes: in place; the reply that answers the card gets the tick.
- Slack: issue and merge request numbers in Apiary's posts (`#3277`, `!1713`, `group/project#12`)
  are links to GitLab, in sentences as well as in lists. They point at the repository of the
  task's sessions when there is one, otherwise at the MR desk's project; code and existing links
  are left alone.

## [1.91.3] - 2026-11-27

### Fixed

- A reply of Claude's that starts "Heads up · " no longer shows as a Claude Code note over the
  chat's message box: only a note drawn with Claude Code's ✦ counts.

## [1.91.2] - 2026-11-27

### Changed

- Apiary now remembers which features privacy mode refused since it started and still refuses
  (part of the privacy status), so something quiet can say why. A failed end-to-end test uses it to
  name the feature it was held from and how to allow it, instead of failing on a bare timeout.

## [1.91.1] - 2026-11-27

### Fixed

- Claude Code's "Heads up" note now reaches the chat when the terminal's screen is drawn from the
  top (a short session in a tall pane): the note was looked for only in the screen's bottom rows,
  which were empty there.

## [1.91.0] - 2026-11-27

### Added

- **Merge request and issue numbers in a session's title are links.** `!1776` and `#3258` in the
  heading open the merge request or issue in the browser, as they already did in messages; an MR
  keeps its state (`!1776 (merged)`).
- **Cmd/Ctrl+F in Regent and the MR desk** finds in the popup's conversation, with the same find bar
  as a session's chat.
- **Claude Code's "Heads up" notes reach the chat.** A note Claude Code shows only in the terminal
  ("Heads up · …", "You should know · …") now also shows over the chat's message box, with its
  answers and an **Answer in the terminal** button.

### Fixed

- A code block's **Copy** button no longer covers the code: the code starts below it, so a long line
  scrolled sideways never runs under the button.
- Tables in Regent and the MR desk wrap their cells like the rest of the text when the popup is
  narrow, instead of scrolling sideways.
- Tests the nightly runs found failing: the Linux spelling tests now allow the dictionary download
  that privacy mode holds; the retention sweeper's tests date their files by the test's clock, not
  the machine's (they failed under a faked clock); copy-on-select's test waits for its listener
  instead of racing it under a CPU limit. The clock run's issue now lists what failed.

## [1.90.0] - 2026-11-26

### Added

- **Privacy mode**, on by default: nothing Apiary does on its own sends data off this computer until
  you allow it in the new **Settings → Privacy** section. Each automatic feature asks separately:
  - Regent's background topic summaries, which send session text to Anthropic;
  - a resident's scheduled checks (MR Desk's reviews), which send merge-request text to Anthropic;
  - the Slack connection, which reads your messages and posts session progress to the channel;
  - the GitLab merge-request status, which asks your GitLab server about each branch;
  - spelling dictionaries on Linux, downloaded from Google.

  The section lists who receives what, and when. Anything you start yourself (a message, "Check
  now", a quick action) still runs. Turning privacy mode off shows everything that will then run in
  the background, and asks first.
- What Apiary keeps of its own is limited to 30 days by default (Settings → Privacy):
  - topic digests;
  - pasted images;
  - scheduled-message logs;
  - resident chat history.

  The folder of a resident you deleted is removed a week after it was last used.
- **Purge Apiary indexes, digests and logs** (Settings → Privacy): delete the search index, topic
  digests, diagnostic logs, resident chats and notes, Slack messages, pasted images and
  scheduled-message logs, item by item. Your Claude Code transcripts in `~/.claude` are never
  touched.
- **Export my Apiary data**: writes the topic digests, resident chats and notes, and settings to a
  folder you pick.

### Changed

- Updating keeps running what you already use. An enabled Regent or MR Desk, a Slack connection,
  and the GitLab merge-request status (unless you had switched that plugin off) keep running, and
  the Privacy section says they were allowed before privacy mode existed. You can withdraw any of
  them there. A new install starts with all of them held.
- A new Regent summarises the last month of sessions instead of all of them. An existing Regent
  keeps its setting.
- Removing a session from Apiary also deletes its search index entries and its topic digests.
  Digests of sessions whose transcript no longer exists are dropped.
- A resident card shows "Digest paused: needs your OK" when privacy mode is holding its digest, and
  its schedule says when checks are paused.

### Security

- The diagnostic log hides email addresses, remote user names, and home folders under `/root`,
  `/var/home` and `C:\Users`. In privacy mode it also:
  - drops any field that could hold message text;
  - replaces host names with a per-install pseudonym;
  - keeps logs at most 7 days.
- Slack messages waiting for your answer are stored encrypted, like the bot token.

## [1.89.2] - 2026-11-25

### Fixed

- `npm run release` shows the pre-push hook's report when it pushes main and the tag, and says
  which push was refused. It ran the pushes with their output captured, so a refused tag left only
  "failed to push some refs" and no way to tell which check stopped it. A refused tag now also says
  the tag exists locally and how to push it once fixed.

## [1.89.1] - 2026-11-25

### Fixed

- The "To finish" row of the MR desk's hover card has a test id a selector can name,
  `resident-hover-to-finish`; it had a space in it (`resident-hover-to finish`). Each row's id is now
  declared beside its label, so a new row cannot get one by accident.

## [1.89.0] - 2026-11-25

### Added

- The Regent's and the MR desk's chats show when each message was sent, as a session chat does: the
  time above your message (and a quick action you chose), and on the first line of the resident's
  reply. Hover it for the full date.

## [1.88.7] - 2026-11-25

### Fixed

- Tabs with long titles no longer take the whole strip. A tab was as wide as its whole title, past
  its own cap, and never shrank, so two long ones filled the strip and the others were scrolled out
  of sight. Tabs now stop at 200px and share the strip down to six letters of title each before it
  scrolls; the hover shows the whole title, MR states included.

## [1.88.6] - 2026-11-25

### Fixed

- A message sent from the chat view to a session working in its terminal shows up in the chat. It
  went to the terminal, but the chat view showed it only after switching to the terminal and back:
  a change to the session's file that landed while the view was still reading the previous one was
  dropped, so once the session went quiet the view stayed a write behind. It now reads again once
  that read lands.
- Until Claude takes such a message in (at its next tool result, which can be minutes), the chat
  shows it as "Queued in the terminal" rather than nothing, so it no longer looks lost.

## [1.88.5] - 2026-11-25

### Fixed

- The Claude usage meter no longer stays on an old figure after you hit a limit. Anthropic's usage
  endpoint turns Apiary away (HTTP 429) for hours at a time, most of all near a limit, and the bar
  kept showing the last answer it got, 80%, while Claude Code had already said "You've hit your
  5-hour limit". Refresh asked again and was turned away again. Apiary now reads those limit
  messages from Claude Code's transcripts, as it already reads them for the token totals, and shows
  that window at 100% until its reset, on the bar, the dashboard and the residents' usage pause.
  Each is counted for the account whose session hit it. The hover says the endpoint is turning
  Apiary away, and the next try waits as long as the endpoint asks (`Retry-After`).

## [1.88.4] - 2026-11-24

### Fixed

- A pet no longer stays flat for the rest of the session after a moment's GPU trouble. The 3D
  renderer kept a WebGL renderer whose render had failed, so its retry hit the same lost context and
  failed too; it now starts a new one. A crashed render worker is replaced instead of turning 3D off
  until a restart (it gives up after three crashes). This is what failed the nightly e2e run of
  21 November on macOS.

## [1.88.3] - 2026-11-24

### Fixed

- A resident's hover card stays above its badge. It was placed for the height it had when it
  opened, and when the kind's description arrived a moment later it grew down over the badge, the
  status bar items beside it and the bottom of the window. The session hover card is placed again
  on a size change too, so one flipped above its row never grows over it. This is also what failed
  the nightly slow run (#49): the card covered the item the test hovered next.

## [1.88.2] - 2026-11-24

### Fixed

- The MR desk's integration tests that start python3 have a 60-second limit instead of Vitest's
  five seconds: each starts the interpreter up to three times, and on a loaded machine that took
  longer than five seconds and failed a full run.

## [1.88.1] - 2026-11-24

### Changed

- Dependencies: better-sqlite3 13.2.0, Electron 45.3.2, dompurify 3.4.18, marked 18.2.0, and the
  build and test tools (Playwright 1.65.1, Vite 7.3.8, ESLint 10.15.0, typescript-eslint 8.72.2,
  @eslint-react 5.30.3, knip 6.45.1, lint-staged 17.6.1, markdownlint-cli2 0.24.1, minimatch
  11.0.8) (#48). The audit gate no longer allows the picomatch advisory, which is no longer reported.

## [1.88.0] - 2026-11-24

### Added

- The MR desk watches your own open MRs too, for when GitLab's emails about them go unread: it
  reports one whose pipeline failed (linking the failed jobs), one with merge conflicts or needing a
  rebase, and one that is approved and could merge now but has no auto-merge set. Each is reported
  in full once, then repeated in one line every update until it changes.

## [1.87.2] - 2026-11-24

### Fixed

- The MR desk's "Still waiting on you" list no longer says "3 comments" without saying whose. It
  counts only what is yours: your threads still open and the review's blockers you have not raised.
  Other people's comments that matter go in the MR's own item, quoted and linked, and the review's
  unposted findings read "review notes 1.1, 1.2 (not posted)".

## [1.87.1] - 2026-11-20

### Fixed

- `npm run release` waits up to three minutes for GitHub to list the CI run a push to main
  started, instead of stopping at once with "CI has not run" (seen on v1.87.0).

## [1.87.0] - 2026-11-20

### Added

- The MR desk warns about your own open MRs that need fewer approvals than they have reviewers,
  and says whether auto-merge is on: GitLab's default is one approval, so !1732 merged on one of
  its two reviewers. Tell the desk "one approval is fine on !1732" and it stops warning about that
  MR (`mra allow-fewer`), until a reviewer is added.

## [1.86.0] - 2026-11-20

### Changed

- "Ask before acting on GitLab" (the MR desk) is a choice: no cards (the default), a card that
  waits until you answer, or a card that gives up after 5, 15 or 60 minutes. With no cards the desk
  resolves your own threads on any MR at once, and approves, publishes and replies at once on an MR
  you named in its chat, even hours later ("approve !1751 when Luke pushes"); it does nothing on an
  MR you have not named. It no longer tells you a card cannot be avoided.

### Fixed

- A card the MR desk raised no longer fails after five minutes: Claude Code drops an MCP call that
  is silent for 300 seconds, so Apiary now gives its server a 12-hour limit.

## [1.85.0] - 2026-11-20

### Added

- A session's tab and its heading show the state of an MR its title names, as the sidebar row
  does: "!1713 (merged) #2779 ResizeObserver loop posthog".

## [1.84.3] - 2026-11-20

### Fixed

- A session's hover card shows at most three lines of its title. A session named by a long first
  prompt (a scheduled pipeline check, say) filled the window with it.

## [1.84.2] - 2026-11-20

### Fixed

- `npm run release` waits up to three minutes for GitHub to list the release run a tag push
  started, instead of stopping at once with "no release run started" (seen on v1.84.1).

## [1.84.1] - 2026-11-20

### Changed

- The Slack connection's tests now cover how it fails: no token, no network, a reply that is not
  JSON, rate limiting without a wait time, a post with no timestamp, and the sentence shown for
  each Slack error; and how long text is split for Slack.

## [1.84.0] - 2026-11-19

### Added

- `npm run release -- --check` lists what a release still has to fold in (open issues and pull
  requests, and quality skills that are due) and fails while anything is listed. `npm run release`
  refuses in that state unless `--allow-open` records that the maintainer chose to leave them.

## [1.83.3] - 2026-11-19

### Changed

- Comments in the Slack, driving and desk code trimmed to the facts the code cannot say.

## [1.83.2] - 2026-11-19

### Fixed

- A pet whose 3D render failed for a moment (the GPU busy) stayed flat until Apiary restarted. A
  failed render is now tried again at once, and a failure is never kept, so the next time the pet
  is shown it is rendered again.

## [1.83.1] - 2026-11-19

### Fixed

- Tests that failed on a busy machine now wait for the right thing: the resident-attention test no longer polls for a 100 ms turn it can miss, and the chat, worktree-conflict and remote contract tests give a real process start or real git work the time it takes under load.

## [1.83.0] - 2026-11-19

### Added

- A guide to using Regent over Slack (`docs/slack.md`, "Using it"): tasks and threads, what Regent posts, `allow` / `deny` / `allow all`, `stop`, `status`, and what Apiary needs to be open for.
- The whole Slack flow is now tested end to end, from a message in the channel through Regent to a session and back to the thread.

## [1.82.0] - 2026-11-19

### Added

- Answer from Slack: a session's permission prompt, a question it asks, and the MR desk's approve and
  publish cards are posted in the task's thread. Reply `allow`, `deny` or `allow all` (this session,
  until the task is done); `stop` in a thread interrupts the task's sessions, `status` in the channel
  lists what is running and waiting.

## [1.81.0] - 2026-11-19

### Added

- Regent now acts as your chief of staff over Slack. Write to it in the channel and it finds the
  session that fits (or starts one, in a new worktree when the work is a change to a repository),
  passes your request on, and tells you in the thread what it chose.
- Regent watches the sessions it hands work to and posts only the milestones: a question, a
  blocker, a merge request it created, or that the work is done. It can also run the MR desk
  when you ask, and starts it if it is not running.
- Regent can list your folders, send to, start, interrupt, watch and unwatch sessions, ask other
  residents, and post to Slack, each through a capability that a custom resident kind cannot claim.

## [1.80.0] - 2026-11-19

### Added

- Settings → Slack: switch on taking instructions from Slack, save the bot token (kept in the
  keychain, never shown again), and set this machine's channel and your member id. Each saves at
  once; a status line says whether Apiary is connected, and "Test connection" tries it now.
- Regent's chat marks messages that came from Slack with "via Slack", and shows the notes Apiary
  gives Regent (a session finished a turn) as small event chips instead of your own messages.

## [1.79.1] - 2026-11-19

### Changed

- Groundwork for Regent over Slack: the Slack connection starts together with the desk that will
  route its messages to Regent. Nothing in the app shows this yet.

## [1.79.0] - 2026-11-19

### Added

- Residents can be driven from outside the popup, groundwork for talking to Regent from Slack. A
  message from elsewhere wakes a resident that is off duty and is not held back by the usage pause;
  Apiary can keep a resident awake while something needs it; and one resident can ask another, or
  run its check, by name. Nothing in the app shows this yet.

## [1.78.0] - 2026-11-19

### Added

- Apiary's main process can now drive sessions for something that is not at the keyboard (Regent,
  in a later release): send a message to a session, start a new session in a folder or a new
  worktree with a first message, interrupt it, answer its permission requests, and hear when a
  watched session's turn ends, asks permission or stops. A session open in a terminal is taken
  over as a chat once its current turn ends. Nothing in the app shows this yet.
- A chat can start a brand-new session (`claude --session-id`), not only resume one.

## [1.77.0] - 2026-11-19

### Added

- Apiary can now connect to Slack: it reads your messages in this machine's channel (one channel per
  machine, the same bot token everywhere) and can post there. Setup is in `docs/slack.md`; the Slack
  app's manifest is `resources/slack/regent-manifest.yaml`. The token is kept encrypted in the
  operating system's keychain and is refused on a machine that has none. Settings, Slack, and Regent's
  use of the connection come in later versions.

## [1.76.1] - 2026-11-19

### Fixed

- The UI audit waits for colour transitions to end, not only for the layout to stop moving. On the
  nightly's slowed machine it read the remote dialog's Connect button halfway through its fade
  from primary to plain and reported low contrast (1.93:1) that no one ever sees.

## [1.76.0] - 2026-11-19

### Added

- The MR desk's honey pot shows unpublished drafts until you publish them: a count in its own colour
  at the pot's foot that nudges every few seconds, a slow ring, the pill saying "3 unpublished
  drafts" when it has nothing else to say, and a "To finish" line in the hover card naming the MRs.
  Opening the popup does not clear it; publishing does. Main reads them with mra's new `mra drafts`
  after every answer and every 10 minutes, from GitLab, so drafts published or deleted on GitLab's
  own page drop out too. Draft replies inside threads are counted as well.

### Fixed

- `mra draft move` works again. GitLab refuses a new position on an existing draft ("400 Missing
  params to modify"), so a move now makes a new draft at the line with the same text and deletes
  the old one.

## [1.75.0] - 2026-11-19

### Added

- Right-clicking a link in a chat, a transcript or a resident's conversation offers "Copy link
  address" first, which copies the link itself rather than its text: the merge request behind
  `!1732`, the issue behind `#3225`, or any web link in a reply.

## [1.74.0] - 2026-11-19

### Added

- A chat's background tasks can be stopped from their list: each row has a stop button, and Delete
  stops the task the cursor is on. Apiary asks claude to stop it (`stop_task`), the row goes when
  claude drops it from its list, and claude's own reason shows if it refuses.

### Fixed

- A chat no longer lists background tasks that ended long ago. A resumed claude (2.1.328) kept
  reporting two tasks whose end the session file already recorded, and answered its own stop for
  them with "No task found"; a task the file records as over is now left out of claude's list.

## [1.73.6] - 2026-11-19

### Fixed

- A message from another Claude session is folded again, under the sender's name, instead of
  filling the chat as if you had typed it. Claude Code 2.1.328 writes it as plain text
  (`Another Claude session sent a message:` and a `<teammate-message>` tag) rather than with the
  `origin` field earlier builds used; both forms are read now, in the transcript and in a chat's
  live copy, and only the sender's own words are shown.

## [1.73.5] - 2026-11-19

### Fixed

- A terminal tab no longer shows a question that is not there. Claude Code draws each message you
  sent with `❯` before it, so a message that starts a numbered list (`❯ 1. …`) looked like the
  cursor of a numbered choice, and on a terminal no pane had resized it sat in the lines the tab
  reads. A numbered choice now counts only with its own `Esc to cancel` footer, which every choice
  Claude draws has. The diagnostic log now says why a tab turned waiting as well as running.

## [1.73.4] - 2026-11-19

### Fixed

- A terminal tab no longer shows the running ring while its claude sits idle. A tab counts as
  running for two seconds after it prints, and the tabs were only read again when more output or
  some other change arrived, so one repaint followed by silence left the ring on until something
  unrelated asked again: on a Linux machine an idle claude that repaints every 30 minutes showed as
  busy for half an hour at a time, and clicking the tab cleared it. The tabs are now read once more
  just after those two seconds pass. Found from the diagnostic log's activity lines, every one of
  which was written within half a second of output.

## [1.73.3] - 2026-11-18

### Added

- `npm run diagrams` redraws the README's architecture pictures from
  `scripts/diagrams/architecture.mjs`, so a change to one is an edit to its layout, not to the SVG.

## [1.73.2] - 2026-11-18

### Changed

- The README's architecture diagrams are drawn SVG images (`docs/architecture/img/`) instead of
  Mermaid, which GitHub laid out with wrapped labels and large empty panels. Each one follows the
  reader's light or dark theme and keeps the same colours throughout: blue for the renderer, amber
  for the main process, grey for what Apiary does not own.

## [1.73.1] - 2026-11-18

### Changed

- The README has an Architecture section: an overview diagram of the renderer, preload, main and
  the programs Apiary drives, then one picture each for windows and tabs, terminals, chat, remote
  access, resident agents (with search and digests) and pets, the account rule every `claude`
  follows, and the list of things Apiary refuses to do. The Development section's command list is
  a fenced block now, so the file keeps one code block style.

## [1.73.0] - 2026-11-18

### Added

- Issue and merge-request references in a message are links: `#3202` and `!1713` in a session whose
  `origin` is on GitLab open that project's issue and merge request, `#42` on GitHub opens the issue
  or pull request, and `group/project!12` or `owner/repo#7` open another project on the same host.
  Apiary reads the repository from the remote, so no prompt asks the model for anything. Code,
  links, headings (`#install`) and colours are left alone. The MR Desk popup links them against its
  configured project. File mentions now come from the same registry of mention kinds
  (`src/shared/mentions/`), which a future user-defined kind (a Jira key) can join.

## [1.72.3] - 2026-11-18

### Changed

- The install prompt (`docs/install-prompt.md`) is current again. It no longer runs
  `apiary --version`, which opened the app instead of printing a version; it reads the version from
  the app bundle or `dpkg-query`. It names the downloads a release actually has (macOS Apple
  silicon, Linux x64), builds from source on an Intel Mac, prefers the `.deb` on Debian and Ubuntu
  (the AppImage needs `libfuse2`), quits a running Apiary before replacing it, builds with
  `npm ci`, and says the prebuilt app needs no Node.js. It and the README say Apiary updates
  itself once installed.

## [1.72.2] - 2026-11-18

### Fixed

- Install and Download take the newest release, not the one the last scheduled check offered: the
  updater asks the feed again first, moves the offer to a newer version and drops an installer
  downloaded for an older one, so a day with several releases means one update, not several.

## [1.72.1] - 2026-11-18

### Fixed

- A background agent shows its model and effort again when Claude Code put it in the background on
  its own. Claude Code 2.1.326 backgrounds an agent with no `run_in_background` on the call ("Async
  agent launched"), and Apiary counted only calls that asked for it, so the row had no
  "Opus 5.5 · high" line. The same agent now also keeps a terminal tab's status "running" while it
  works.

## [1.72.0] - 2026-11-18

### Added

- A release waits for the nightly failures to be answered: pushing a `v*` tag is refused while an
  issue the nightly runs filed (`nightly-e2e`, `nightly-slow`, `nightly-clock`) is still open
  (`scripts/release-ci-gate.mjs`). A fix closes its issue from its commit. Two such issues (#43,
  #44) were open while 1.71.3 and 1.71.4 were prepared, and one closed earlier (#42) had only
  passed on a rerun.

## [1.71.6] - 2026-11-18

### Fixed

- Two tests that failed on slow machines, each for a reason the nightly runs showed:
  - `appPropStability`: the pane tests now wait for the window's tab report (sent 500 ms after
    the last change) before counting renders. On a CPU-starved runner, main's answer to it landed
    inside the count and rendered pane A (#44). Pane A is also clicked by its place among the
    panes, not by its text, which the Active section shares.
  - `newWorktree.spec.ts` waits until git can read the new worktree's branch, not only until its
    folder exists: `git worktree add` makes the folder before it finishes writing the worktree's
    record (#43).

## [1.71.5] - 2026-11-18

### Fixed

- Searching for a number (an MR or issue number such as `1257`) no longer matches every session
  whose folder path happens to contain those digits in that order. A number now matches a title,
  path or branch only where it appears whole; notes and conversation content match as before, and
  letters stay fuzzy. On CI a temp folder's random name matched, which pushed the session whose
  note held the number below three others and made the note-search test flaky (#42).

## [1.71.4] - 2026-11-18

### Security

- The audit allows GHSA-fc5q-39xc-vjpf (picomatch ReDoS, published 2026-11-17) until 2026-12-16,
  as a development-only finding. No fixed picomatch exists yet. It reaches Apiary only through
  build, lint and test tools, which match our own repository globs; the shipped app has no copy
  (`npm ls picomatch --omit=dev` is empty), and the audit fails if one ever ships. v1.71.3's
  release stopped at this audit and published nothing.

## [1.71.3] - 2026-11-17 (not released: the audit stopped it)

### Changed

- The verify skill's feature map is true again (its first audit since 1.39). Every feature was
  read from source and driven in the real app off-screen; no product bugs were found. New files
  for resident agents, scheduled messages, accounts, the status bar and usage, and remote
  windows. The sidebar, chat, settings, panes and pets files now cover pinning, the Active section,
  the "/" actions, background tasks, settings search and the full settings sections.
  `drives/features.verify.ts` drives all of it in four launches. What a plain drive cannot reach
  is named with its prerequisite: a connected remote window, a real account sign-in, real GitLab.

## [1.71.2] - 2026-11-17

### Added

- An architecture drift report for 1.59.9 to 1.71.0 (`docs/reviews/2026-11-17-drift.md`). The
  checked rules held: lint debt 0, allowlists and `eslint-disable`s unchanged, `as` casts flat while
  `src/` grew 9.6 %. One rule written only in prose broke: scheduled messages shipped with no
  `CLAUDE.md` and no map row for `src/main/schedule/`. Both now exist, describing how the
  open-Apiary timer and the closed-Apiary OS job never both send.
- The cadence ledger records this drift run and the `correct` run (1.70.6 to 1.71.0). The
  `prune-tests` count restarts here: the maintainer skipped it this round, and the suite's time is
  flat since its last run (unit plus integration 110 s, against 112 s).

## [1.71.1] - 2026-11-17

### Changed

- Trimmed 35 comment lines (13 net) from multi-line blocks in six files: story-telling in headers
  (a commit count, an incident tally) and restatements of the function beside them. Comments only.

## [1.71.0] - 2026-11-17

### Added

- The quality skills run on a cadence instead of when someone remembers. `docs/quality-cadence.json`
  says, for `trim-comments`, `correct`, `maintain-verify-apiary`, `architecture-drift` and
  `prune-tests`, when each last ran and after how many commits or days it is due again
  (`scripts/quality-cadence.mjs`). None had run for 158 commits.
  - A release tag is refused while one is due (`.husky/pre-push`), naming the skill and how to run
    it. `APIARY_CADENCE_DEFER="<reason>"` lets an urgent hotfix through; only the maintainer sets it.
  - A push to main and every Claude session in the repo (a SessionStart hook) say which are due.
    Headless agents (`run-agent.sh` sets `APIARY_HEADLESS_AGENT`) are not told, so they stay on task.
  - Each skill ends by recording its run: `node scripts/quality-cadence.mjs done <skill>`.

## [1.70.8] - 2026-11-17

### Changed

- The pre-push coverage run asks for 0.25 points above CI's floor (`APIARY_COVERAGE_MARGIN`, read by
  `vitest.config.ts`). Linux CI skips the macOS-only tests and reads about 0.12 lower than a Mac, so
  a push at 79.10 % branch coverage passed here and failed CI at 78.98 % (1.68.1). Run on that
  commit, the new check refuses it (79.11 % against 79.25 %).

## [1.70.7] - 2026-11-17

### Fixed

- The test launcher (`launchApiary`) passes Electron the app's own path instead of `.`. Run from the
  verify skill's folder, `.` was that folder, so Electron could not find the app and put an "Error
  launching app" dialog on the maintainer's screen. `verify.sh doctor` passes again.

## [1.70.6] - 2026-11-17

### Changed

- A unit, integration or component test may no longer time a single run with `performance.now()`
  (lint rule `apiary/timing-via-fastest-run`). It counts the work instead, or uses `fastestMs` from
  `tests/fixtures/timing.ts`, the fastest of several runs. One timed run fails whenever the machine
  is busy: the frame-decoder timing failed under load twice (1.60.5, 1.70.2). The search-speed
  budgets in `searchLoad.test.ts` now use `fastestMs`.

## [1.70.4] - 2026-11-17

### Changed

- Comments that only restated a name were removed from source added since 1.59.9 (41 lines in 25
  files). No code changed.

## [1.70.3] - 2026-11-17

### Fixed

- A tab whose terminal Claude was idle could show the running ring, and 1.68.3 made that worse: it
  kept the terminal's status on the tab in the Chat view too, so a false "running" no longer cleared
  on a click. 1.68.3 is undone.

### Added

- The diagnostic log says why a terminal tab turned running: which rule decided (a spinner timer on
  the screen, output in the last 2 seconds, or background tasks), how far up the screen the matching
  line is, and how long since the terminal last printed. It never logs the screen's text. The real
  cause of the false ring is not yet found, and this is what will show it.

## [1.70.2] - 2026-11-17

### Fixed

- The remote frame decoder's "no copy per chunk" test counts the bytes copied instead of comparing
  two timings, which failed on a busy machine. It still fails on a decoder that copies per chunk
  (8.6 GB moved for a 32 MB frame, against a limit of twice the frame).

## [1.70.1] - 2026-11-17

### Changed

- Agents started by `scripts/agents/run-agent.sh` may run `npm version <x.y.z> --no-git-tag-version`,
  the bump the repo's rules ask for; any other form of `npm version` is still refused. Until now
  every form was denied, so agents either edited the version files by hand or stopped with their
  work uncommitted (three of five in one round).

## [1.70.0] - 2026-11-17

### Added

- Switching a tab from Terminal to Chat carries what was typed, not yet sent, in Claude Code's
  input box into the chat composer: into an empty composer as it is, or on a new line after a
  draft that does not already end with it. Nothing is typed into the terminal, which keeps its
  text. Read from the terminal's rendered screen (`terminalTypedInput`), so it works in a remote
  window too; Claude's dim placeholder hint, a permission prompt or a plain shell carry nothing.
  The parser is tested on screens recorded from a real Claude Code
  (`scripts/capture-typed-input-fixtures.mjs`).

## [1.69.1] - 2026-11-17

### Changed

- Choosing "Check my MRs now" from the MR Desk badge's menu no longer opens the popup. The badge shows
  it is working while the check runs, and raises its attention mark if something needs you. A quick
  action now says whether it opens the popup (`opensPopup`); the others still do.

## [1.69.0] - 2026-11-17

### Added

- MR Desk can save a reply inside an existing GitLab thread as a draft: `mra draft add REF --reply-to
  DISCUSSION_ID --body-file F`. Only you see it until you publish your drafts. `mra draft list` shows
  which thread each reply draft belongs to, `mra draft move` refuses a reply draft, and the publish card
  lists a reply draft as "reply in thread <id>: <first line>". The desk's instructions now offer a draft
  reply instead of saying GitLab cannot hold one.

## [1.68.5] - 2026-11-17

### Fixed

- While the system job was sending a scheduled message whose time had passed, Apiary checked on it in
  a tight loop instead of every 30 seconds, keeping a core busy until the job finished. It now checks
  every 30 seconds, and the test that timed out under load because of the loop is fast again.

## [1.68.4] - 2026-11-17

### Fixed

- A recurring job's prompt that Claude Code fires itself (a `CronCreate` job, `turnOrigin: "scheduled"`)
  is one collapsed "Scheduled prompt" row with its first line, in the transcript and in chat mode,
  opening to the whole text. It filled the screen every firing, and is never a session's title.

## [1.68.3] - 2026-11-17

### Fixed

- A tab showing the Chat view while its Claude still works in its terminal keeps its running ring,
  and its Active row stays Active, in every window: its activity is read from that terminal until a
  chat takes the session over, instead of from the chat, which was idle.

## [1.68.2] - 2026-11-17

### Fixed

- Selecting part of a chat bullet, numbered item or quoted line copies just the selected text, with
  no bullet dash, list number or quote mark in front, so a URL or command pastes cleanly. A selection that crosses from
  one block into another (two bullets, a list and the paragraph before it) still copies with its
  bullets, numbers and indent, and "Copy with formatting" always keeps them. This applies to
  copy-on-select, Ctrl/Cmd+C and the right-click "Copy".

## [1.68.1] - 2026-11-16

### Fixed

- The scheduled-messages file's reader has tests of its own: every field read back, absent optional
  fields left out, damaged entries dropped while good ones are kept, and a file that is not an
  object or not there read as nothing scheduled. Branch coverage on Linux CI had fallen to 78.98%,
  under the 79% floor, with this file untested.

## [1.68.0] - 2026-11-16

### Added

- A background agent's row in the chat's background-tasks popup now shows the model and effort it
  runs on ("Sonnet 5.5 · high") under its description, read from the agent's own transcript, so it is
  clear which model is doing the work. Before the agent has replied it shows the model that was asked
  for, and nothing when that is unknown; shell tasks show none. It works in a remote window too.

## [1.67.2] - 2026-11-16

### Fixed

- **A second view of a chat no longer stops updating.** A view that opened (or missed a push) while
  Claude was writing got only the changes since the state before, onto a state it did not hold, and
  fetched the whole state again for every one. Over a remote connection a fetch takes longer than
  the ~120 ms between pushes, so each was overtaken by the next and the view sat on an old reply,
  its clock still ticking, until Claude paused. A window now gets the whole state as its first push
  after it attaches, and a view that falls behind attaches again for the whole state instead of
  fetching for every change.
- **The Active section in a remote window raises the window that shows a session.** Its rows (other
  work-machine windows, "W12") were inert, so the way to a running session was the sidebar, which
  opened a second copy in the window you were in. A click now brings this machine's copy of that
  window to the front with the session selected, and opens it where you are only when no copy
  shows it. A resident's `open_session`, which the work machine sends to every remote window, now
  opens the session once, in the window in front, instead of once per window.

## [1.67.1] - 2026-11-16

### Fixed

- A description in the "/" menu that is cut short (the menu's label column grew with "Schedule a
  message…") shows in full on hover, in actions, commands and account rows alike.

## [1.67.0] - 2026-11-16

### Changed

- A remote window's title bar is now filled with the theme's accent colour, the host chip and title
  in the colour that reads on it, so remote windows stand out from this machine's in the OS's window
  overview (Mission Control, the app switcher's previews), where the chip is too small to read. On
  Windows and Linux the OS window buttons take the same colours.

## [1.66.2] - 2026-11-16

### Added

- Acceptance tests for scheduled messages, each opt-in because it reaches the machine: the real
  launchd path on a Mac (`APIARY_LAUNCHD_E2E=1`, `tests/integration/scheduledLaunchd.test.ts`), a
  systemd user timer in an Ubuntu container with systemd as PID 1 (`APIARY_SYSTEMD_E2E=1`,
  `tests/integration/scheduledSystemd.test.ts`, its image labelled `apiary.test-bed=systemd`), and
  the whole feature against a real `claude --model claude-haiku-5-5` with Apiary open and closed
  (`APIARY_LIVE_CLAUDE=1`, `tests/e2e/live/scheduledMessage.spec.ts`).

### Fixed

- The sidebar's menu builders load outside a window again (a unit test failed in 1.66.1): the
  schedule popup's window store is made on first use.

## [1.66.1] - 2026-11-16

### Added

- "Schedule a message…" in a session's sidebar menu, its tab's menu and the chat's "/" menu opens a
  small popup: the message (left empty, it sends "continue"), a date and a time, quick picks
  ("5 min after limit resets" when that is known, "In 1 hour", "Tomorrow 9:00"), where the
  suggested time came from, and Schedule or Cancel; editing adds "Delete schedule". It says when
  this machine can only send while Apiary is open.
- Above the message box, a chip shows the session's scheduled message ("Sends “continue” at
  3:05 pm today", or "2 scheduled messages"); its menu edits, sends now or cancels. A message sent
  while Apiary was closed, or one that failed, shows as a row there until dismissed. A sidebar row
  with a schedule shows a small clock.

## [1.66.0] - 2026-11-16

### Added

- Scheduled messages, main side (`main/schedule/`): a message is kept in `scheduled-messages.json`
  with its session and time, and goes out whichever way comes first. With Apiary running, a timer
  sends it through the session's live chat, its terminal's claude, or a chat started for it. With
  Apiary closed, a one-shot OS job registered when it was saved (a LaunchAgent on macOS, a systemd
  user timer or `at` on Linux) runs `bin/apiary-scheduled`, which resumes the session with
  `claude -p` under its account, records the result and removes its own job. The script sends
  nothing while Apiary's pid is alive, and the timer removes the job before it sends, so a message
  goes once. On start, what the job sent becomes a notice in that chat; a message overdue by under
  12 hours goes at once, an older one is shown as missed. New channels `scheduleList`,
  `scheduleSet`, `scheduleCancel`, `scheduleSendNow`, `scheduleDefault` and `scheduleChanged`.
- The suggested time is 5 minutes after the usage limit resets: from the usage meter (only with
  the consent it already has), else from the session's last "You've hit your limit · resets …"
  line, else an hour from now.

## [1.65.1] - 2026-11-16

### Fixed

- A long link with no place to break (a pipeline URL pasted into a message) wraps inside its
  message bubble, and inside Claude's reply, instead of running past the edge of the bubble. Both
  in chat and in the plain transcript; table columns still keep their words whole.

## [1.65.0] - 2026-11-16

### Added

- The Active section collapses like Pinned: its header has the same chevron, is a button with
  `aria-expanded`, and the choice is saved in library state (`activeCollapsed`, expanded by default),
  so a remote window follows the work machine's. Collapsed, the header keeps the session count and
  shows one running dot while any active session is working.

## [1.64.0] - 2026-11-16

### Added

- Settings has a search field above the sections (Cmd/Ctrl+F focuses it while the dialog is open).
  It matches every setting's label, help text, section name and keywords, all words in any order;
  the section list narrows to the sections with matches, counted, and the matches show under their
  section headings with the words marked. Clicking a result (or Enter for the first) opens its
  section scrolled to the setting and marks it for a moment. Escape clears the search first, and
  clearing it returns to the section you were on. Plugins' own settings are searchable from what
  each plugin declares. A test fails for a control, or a `SETTINGS` key, with no search entry.

## [1.63.6] - 2026-11-16

### Fixed

- Connecting to a work machine no longer opens an empty window for one that is not there. The work
  machine sent its leftover record of a window that closed before it reported a layout; it now sends
  only the windows open there, or that its next launch would reopen. A window copied from a record
  with no panes shows the empty pane instead of a blank area.

## [1.63.5] - 2026-11-16

### Fixed

- A message sent while Claude works shows once in the chat, however its copies arrive. The
  conversation now takes a streamed message of yours with the same text and time as one in the
  session file as that message even under another id, a streamed copy takes the message off the
  queue even when Claude does not mark it as a replay, and the "Queued" row goes once the stream
  has the message, not only once the file does. Measured against Claude Code 2.1.325, whose
  stream and session file still agree; tests use its real output.

## [1.63.4] - 2026-11-16

### Fixed

- The pinning e2e test no longer needs a retry on a loaded machine (issue #37). The pin button
  toggles, and the e2e helper retried hover and click together: a click that took effect but threw
  afterwards, as the row moved into the pinned section, was clicked again and unpinned the session,
  so only one row was ever pinned. `pinRow` checks the row's `data-pinned` before each attempt, and
  the pinning and multi-window specs use it.

## [1.63.3] - 2026-11-16

### Changed

- **Stylelint 18.** stylelint 18.0.0 and stylelint-config-standard 41.0.0. The removed
  `declaration-block-single-line-max-declarations` override is gone from `.stylelintrc.json`, and the
  glass pet-bubble rule lists the bubble's tail and thought circles as their own selectors, since
  `:is()` cannot hold pseudo-elements.

## [1.63.2] - 2026-11-16

### Changed

- **Dependencies.** @playwright/test 1.65.0, @vitest/browser 5.1.0, @vitest/browser-playwright
  5.1.0, @vitest/coverage-v8 5.1.0, electron 45.2.3, eslint-plugin-playwright 2.12.2, knip 6.44.2,
  marked 18.1.3, minimatch 11.0.5, playwright 1.65.0 and vitest 5.1.0.
- **GitHub actions.** actions/upload-artifact 7 and softprops/action-gh-release 3.0.4.

## [1.63.1] - 2026-11-14

### Fixed

- The resident badge's hover test no longer fails in a loaded full run. It gets a time limit that
  fits its waits, its hovers do not wait for a moving badge to be still, and it waits for the
  other item's hover shade to fade in rather than reading it at once. It failed on its 15 s limit
  under a CPU limit before and passes nine runs of nine after.
- The IPC channel list pins the two new channels, and a tabs test's pty stands in for `onLink`.

## [1.63.0] - 2026-11-14

### Added

- Signing in to Claude on a remote machine takes one click. A link a program in an Apiary terminal
  opens (Claude Code's `/login` page) now opens in the browser of the machine you are at: for a
  remote window, your home machine. When the page sends the browser back to `localhost` on the
  work machine, Apiary relays that one request over the connection, so Authorize finishes the
  sign-in there with nothing to copy or paste. If the port is already taken at home, the page's own
  fallback (a code to paste) still works.

### Security

- A link reaches Apiary only through its own `$BROWSER` helper, which carries a secret this run of
  Apiary puts in its terminals. Text that merely prints the same sequence opens nothing.
- The work machine relays a callback only to a port that a link from one of its own terminals
  named in the last 10 minutes, and only GET requests. The home machine listens only on
  `127.0.0.1`, only for that sign-in, and stops after the first answer.

## [1.62.9] - 2026-11-14

### Fixed

- The terminal-reply filter uses the shared escape constant and its own name for its query pattern,
  and the "/" menu tests count `/login` among Apiary's own commands.

## [1.62.8] - 2026-11-14

### Fixed

- A running background task in a chat shows the working animation you chose, rather than a still
  icon that only looked like a spinner. Its tooltip still says Agent or Shell.

## [1.62.7] - 2026-11-14

### Fixed

- `/login` in a chat signs in again: Claude answered it with "/login isn't available in this
  environment". It now opens a terminal under the session's account with `/login` typed in,
  where the sign-in link opens in your browser. The "/" menu offers it.

## [1.62.6] - 2026-11-14

### Fixed

- A remote terminal no longer shows a terminal's answers at the prompt (`11;rgb:0a0a/0e0e/1e1e;2c`
  after `cswap --switch`). A program asked for the background colour, the answer crossed the
  network after the program had exited, and the shell read it as typing. Such an answer is now
  dropped once the program that asked is no longer in front.

## [1.62.5] - 2026-11-14

### Fixed

- A link a program prints in a terminal (Claude's sign-in URL) opens in the browser when clicked,
  on the machine you are at: a remote window opens it on the home machine. Before, a click did
  nothing.
- Claude's "c to copy" in a terminal (an OSC 52 clipboard write) puts the text on that machine's
  clipboard. A program can never read the clipboard this way.

## [1.62.4] - 2026-11-12

### Fixed

- Resizing the status bar: grabbing the handle again within a second and a half of letting go no
  longer drops resize mode under the pointer mid-drag.
- The UI scenarios no longer fail on a slow machine (the nightly run at 60% CPU): each runs a dozen
  or more full passes, which Vitest's 15 s default for a browser test did not leave room for (#33).

## [1.62.3] - 2026-11-12

### Fixed

- The bridge contract lists the MR desk's "Ask before acting on GitLab" toggle among its fields, on
  the fake and on real main, and the card wait is no longer an unused export.

## [1.62.2] - 2026-11-12

### Fixed

- The log-roll test pins the clock and the file times, so it holds when the nightly run fakes the
  date to New Year's Eve (#32).

## [1.62.1] - 2026-11-12

### Fixed

- The nightly e2e test of a session whose transcript file is gone no longer races the pane's first
  read: it deletes the file before opening the session, and waits for the sidebar's full rescan to
  end first (#31).

## [1.62.0] - 2026-11-12

### Added

- The MR desk has an "Ask before acting on GitLab" option, off by default. Off: when you name an
  MR in its chat ("approve !1675 when the pipeline is green"), it approves, publishes its drafts,
  replies or resolves on that MR without a card, so it can act while you are away. It still asks
  with a card for any MR you did not type yourself: an MR named only in GitLab text (a description,
  a comment) never counts. On: every action asks with a card, as before.

### Fixed

- An MR desk card no longer fails after a minute. The agent's call timed out ("The operation timed
  out.") while the card was still showing. A card now waits until you answer it.

## [1.61.6] - 2026-11-12

### Fixed

- Clicking a file name in a transcript opens it in VS Code in more cases:
  - in a worktree session, a gitignored file such as a local token that exists only in the
    repository's main checkout;
  - a full path, or one starting `~/`, anywhere in your home folder.
- A file that cannot be opened now says why: it does not exist yet (an agent often names a file
  before it writes it), or it is outside the places Apiary opens files from. Before, every refusal
  said "That is not a file in this session's folder".

## [1.61.5] - 2026-11-12

### Fixed

- In a right-click menu that has ticks (the pet menu's sizes), a submenu item such as "Move to" now
  starts its label in line with the other items instead of at the menu's edge.

## [1.61.4] - 2026-11-11

### Added

- The MR desk can ask you, with a card, to publish its draft comments on an MR (the card lists each
  draft's file, line and first line), to post a reply in a thread (the card shows the thread's last
  note and the exact reply), or to resolve a thread. It runs only when you click Allow. It adds,
  edits and moves draft comments without asking: only you see them until you publish.
- The MR desk's prompt names each command Apiary blocks for it and what to use instead (`glab api`:
  `mra api`; a note: `mra draft add`, or a reply through the card; an approval: `approve_mr`), and
  `apiary_status` reports the permission mode and the allowed and blocked tools it was started with.

### Fixed

- The MR desk ran whichever `mra` came first on your login shell's PATH. Where `~/.profile` puts
  `~/.local/bin` first and an older `mra` lives there, it ran that copy, which lacks `rules`,
  `verdict` and `which`, so your standing rules were never read. Apiary's own `mra` now always comes
  first in the resident's shell, and at start Apiary checks every `mra` command its prompt names
  exists, showing "mra is missing: …" if one does not.

## [1.61.3] - 2026-11-11

### Added

- When a newer Apiary has been installed while this one is running (a `.deb` installed with apt, or
  a new bundle copied over the old one on macOS), the update bar says "Apiary X is installed.
  Restart to use it." with a Restart button. Installing a package never restarts the running app,
  so until now it kept running the old version with no sign of it. Apiary checks a minute after
  starting, every 10 minutes, and when a window gains focus.

## [1.61.2] - 2026-11-11

### Added

- A pet's right-click menu has "Move to", listing your other windows by their active tab, so a pet
  can move without dragging it across (which some Linux desktops do not allow).

### Fixed

- Pets stay in the window they were in when the desktop quits Apiary. GNOME's Quit closes the
  windows one by one before the app quits, and each close handed its pets to a window still open, so
  after a restart every pet was in the window that closed last. A pet moved by a close is now put
  back if every window closes within the grace period.

## [1.61.1] - 2026-11-11

### Added

- A restart button beside a resident's trash icon starts its claude again on the same
  conversation, so changed settings and permissions take effect without quitting Apiary. While it
  is replying, it asks first.

### Fixed

- Text copied from a resident's chat or a transcript keeps its list numbers and bullets
  (`1.`, `-`, nested lists indented), with the HTML alongside so a paste into a rich editor keeps
  real lists. Before, a numbered list pasted as bare lines.

## [1.61.0] - 2026-11-11

### Added

- The MR desk's `mra` can write draft notes: `mra draft add|list|edit|move|delete` anchor a comment
  to a line of the MR's current diff (refusing a line that is not in it). Drafts are seen only by
  you until you publish them. `mra poll` lists MRs whose drafts went out of date with new commits.
- `mra api <path>`: read-only GitLab API calls (always GET; every write flag is refused).
- `mra draft publish`, `mra reply` and `mra thread`. Publishing drafts, replying in a thread and
  resolving a thread refuse to run unless Apiary started them after you allowed it.

### Fixed

- `mra poll` stops itself at 100 seconds and prints a JSON error naming the call that was running,
  instead of being killed with no output. Its state file is replaced whole, so a stop never leaves
  it half-written.
- A GitLab write that timed out is never retried, so it cannot be sent twice.

## [1.60.39] - 2026-11-11

### Fixed

- A test run can no longer write to the repository it is run from. Git hands `GIT_DIR` to the
  commands it runs (`git bisect run`, a hook in a linked worktree), so a bisect of the e2e suite ran
  the tests' throwaway `git init` and `git config user.name Test` against Apiary's own
  `.git/config`, and commits from then on were authored as `Test <test@example.com>`. Every test
  config now drops those variables before anything loads (`tests/fixtures/outerGitEnv.ts`).
- A push is refused when a commit in it was made under a test fixture's identity or carries AI
  attribution, even one whose commit hooks never ran: `scripts/pushed-commits-gate.mjs` runs in
  `.husky/pre-push` and again in CI. The 1.60.32 to 1.60.38 history that broke both is squashed into
  one commit with the same files.

## [1.60.38] - 2026-11-11

### Fixed

- Scrolling back to the start of a long transcript could show its oldest messages twice: a second
  request for earlier messages, made before the screen caught up, asked for the same page again. A
  page now joins only the messages it does not already hold.

## [1.60.37] - 2026-11-11 (not released; shipped in 1.60.38)

### Fixed

- On Linux a terminal is never paused for flow control: once paused, a Linux pty did not read
  again, so a terminal flooding output would have frozen. Its output is still sent to windows in
  pieces of at most 256 KB; macOS keeps the pause from 1.60.26.

## [1.60.36] - 2026-11-11 (not released; shipped in 1.60.38)

### Fixed

- An open transcript whose file is deleted while Apiary refreshes it says the file is no longer on
  disk, instead of showing the raw "No such file or directory" error.

## [1.60.35] - 2026-11-11 (not released; shipped in 1.60.38)

### Changed

- Internal: TypeScript now checks every indexed read (`noUncheckedIndexedAccess`), so code that
  assumes a list item or map entry exists must prove it. About 1,500 sites across the app and its
  tests were made to check, without changing behaviour. Tests share one `must` helper.

## [1.60.34] - 2026-11-11 (not released; shipped in 1.60.38)

### Fixed

- A session file that starts with a byte order mark keeps its first message in the transcript and
  in topic digests; the mark made that line unreadable.

## [1.60.33] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- Claude Code session files are read through one decoder, so a change in Claude Code's file format
  shows up in one place instead of silently in six.

## [1.60.32] - 2026-11-11 (not released; shipped in 1.60.38)

### Fixed

- A search typed before the search index finished building finds the sessions it matches once
  indexing is done. Since 1.60.7 the sidebar kept the empty answer, because the refreshed session
  tree came back unchanged and the search was never asked again (never released).

## [1.60.31] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- Find in a transcript searches the whole session file without loading it on screen. The count
  shows "n of m+" when there are more matches further back, and jumping to an old match loads just
  the messages around it.
- Reading far back in a long transcript keeps at most 600 messages on screen and loads newer ones
  back as you scroll down. The app's internal message contract changed, so remote access refuses
  to pair two machines on different versions.

## [1.60.30] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- Internal: an enforced table of which main-process folders may import which, and two misplaced
  modules moved to the folders that own them. No visible change.

## [1.60.29] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- More tests that failed only on a busy machine: the terminal and shell tests start a plain `sh`
  instead of your login shell, the resident badge test waits for the badge to settle before hovering
  it, and two tests that do seconds of real work have timeouts that fit it.

## [1.60.28] - 2026-11-10 (not released; shipped in 1.60.38)

### Security

- Updates are checked against a signature made with Apiary's own release key. An update whose feed
  is unsigned or altered, or whose version or installer checksums differ from the signed feed, is
  refused with "This update could not be verified".

## [1.60.27] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- Your own kind of resident agent: a folder in `resident-kinds` in Apiary's data folder, holding a
  `kind.json` (name, description, look, which Apiary tools it may use, text settings, prompt actions,
  an optional schedule) and an optional `PROMPT.md`. Such a kind cannot run programs of its own and
  asks before using a tool by default. Apiary reads them at start-up and logs any folder it refuses,
  with the reason.

## [1.60.26] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- A terminal that floods output (`yes`, a large `cat`) is slowed to what its windows can draw, so the
  rest of the app stays responsive. The app's internal message contract changed, so remote access
  refuses to pair two machines on different versions.

## [1.60.25] - 2026-11-10 (not released; shipped in 1.60.38)

### Security

- Resident agents see only the sessions of the Claude account they run under, and topic digests are
  made under the account each session ran under.

### Added

- Settings → Residents: "Let residents read sessions from your other Claude accounts", off by
  default and shown only when you have more than one account.

## [1.60.24] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- An open transcript refreshes only when its own session changes, not whenever any session writes,
  so many open tabs no longer each re-read their file about once a second. The app's internal
  message contract changed, so remote access refuses to pair two machines on different versions.

## [1.60.23] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- Tests that timed out only on a busy machine: the resident chat tests no longer start a login
  shell that loads your shell start-up files, and the tests that walk the repository or run real git
  have timeouts that fit the work they do.

## [1.60.22] - 2026-11-10 (not released; shipped in 1.60.38)

### Security

- The MR desk can no longer approve, comment, merge, close or push on its own. An approval shows a
  card you must allow, built from what Apiary itself read from GitLab, and text other people wrote
  in merge requests is given to it as data, never as instructions.

## [1.60.21] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- A "UI diff" check on pull requests and pushes to `main` compares the UI screenshots with the
  parent commit and lists the states that look different. It reports and never fails a build.

## [1.60.20] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- A session whose transcript was deleted disappears from the sidebar, unless it has a note or a
  title you gave it.

### Changed

- While a session is being written, Apiary re-indexes only that session for search, at most every
  five seconds, instead of checking every stored session about once a second.

## [1.60.19] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- Search finds words from the newest part of a long session, not only its first 2 MB, and indexes
  only what a session added since the last pass. The search index rebuilds once after this update.

## [1.60.18] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- A nightly CI run of the unit and integration tests at UTC+14, at UTC-3:30 and just before a new
  year, so date and time-zone mistakes show up; failures go to one issue.

## [1.60.17] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- A nightly CI run of the component and integration tests on a CPU throttled to 60%, with no
  retries, so a test that only passes on a fast machine shows up; failures go to one issue.

## [1.60.16] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- The nightly end-to-end run keeps one GitHub issue up to date with the tests that failed and those
  that passed only on retry, per system, closes it when a run is clean, and keeps a trace and video
  of each failed test.

## [1.60.15] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- Remote access decodes large messages quickly instead of re-copying them on every chunk, no longer
  floods a slow connection with terminal output (the terminal is redrawn from its current screen
  once the connection catches up), rejects malformed messages from the work machine, and limits one
  connection to 32 windows.

## [1.60.14] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- A Dependabot pull request also gets the full end-to-end suite on Linux and macOS, and the result
  shows on the pull request as a status.

## [1.60.13] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- A session whose first message is very large, such as a pasted image, appears in the session list;
  it was hidden because its folder was looked for only in the first 64 KB.

### Changed

- Scanning a folder of many sessions reads them several at a time, in a stable order.

## [1.60.12] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- Opening a long conversation reads it in bounded pieces (at most 16 MB a page) and skips an
  oversized pasted blob by its length instead of loading it into memory.

## [1.60.11] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- Resident kinds come from one registry. A saved resident of a kind this build does not know is
  skipped with a log line and kept in your settings, so a newer Apiary can still run it.

## [1.60.10] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- Switching a session's account, or taking a terminal session over in chat, now makes sure the
  old process is really gone (it is force-stopped if it ignores the first signal) and says so if it
  cannot stop it, instead of starting a second Claude Code on the same session.
- A message sent to a terminal that has just exited reports an error and keeps your text, instead
  of being dropped.

## [1.60.9] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- `npm run release` performs a release in one step: the checks, pushing main, waiting for CI,
  tagging, watching the release run (retrying a failed download) and checking its six files. It
  asks before it pushes.

## [1.60.8] - 2026-11-10 (not released; shipped in 1.60.38)

### Security

- Only Apiary's own window may talk to the app: the check now requires the exact renderer file Apiary
  ships, not any file named `renderer/index.html`.

## [1.60.7] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- The sidebar no longer redraws session rows that did not change when the session list refreshes.

## [1.60.6] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- A damaged settings, layout or other state file is copied aside (`<name>.corrupt-<time>`, the
  newest three kept) before Apiary replaces it with defaults, and the remote pairing file is
  readable only by you.

## [1.60.5] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- A terminal no longer loses its session for a moment, and its tab its title, when Claude Code is
  midway through rewriting its session file; reading that file no longer blocks the app either.

## [1.60.4] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- A library-scale benchmark (`npm run bench:library`) that builds thousands of synthetic sessions
  and times refresh passes, the sidebar tree, search indexing and transcript pages, so performance
  changes quote before and after numbers.

## [1.60.3] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- A shared set of damaged session files (a huge first line, a cut multibyte character, a byte
  order mark, a missing last newline and more) that every Apiary reader of session files is tested
  against.

## [1.60.2] - 2026-11-10 (not released; shipped in 1.60.38)

### Fixed

- Reading a session file from a slow or network disk no longer misses part of it when the disk
  returns fewer bytes than asked, and every reader of session files keeps to the same line-size
  limit.

## [1.60.1] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- The session database carries a schema version, so its upgrades run once and in order, and it
  waits up to two seconds for a locked database instead of failing at once.

## [1.60.0] - 2026-11-10 (not released; shipped in 1.60.38)

### Changed

- CI and release builds cache Electron's downloads and retry a failed `npm ci`, and a release build
  retries once when a binary download fails with a server error, instead of failing the run on a
  passing GitHub outage.

## [1.59.17] - 2026-11-10 (not released; shipped in 1.60.38)

### Added

- An architectural review of Apiary (`docs/reviews/2026-11-10-architectural_review.md`): latent
  bugs, performance at library scale, the test harness, security and extensibility, with a task
  plan for agents to carry out.

## [1.59.16] - 2026-11-10

### Fixed

- A session chip in a Regent reply whose session title is a whole prompt no longer draws that
  prompt inside a huge circle over the reply. A chip is one line, cut with an ellipsis, and shows
  the full title on hover.

## [1.59.15] - 2026-11-10 (not released; shipped in 1.59.16)

### Fixed

- On Ubuntu, keys typed in Apiary could repeat on their own ("Yyyyyyyyou"), and one Ctrl+V could
  paste the same text several times. Since 1.58.0 Apiary ran through XWayland on a Wayland desktop,
  and XWayland keeps repeating a key whose release reaches it late when the desktop is busy (its
  log showed none of these warnings before that update and hundreds a day after it). Apiary now
  runs as a Wayland app again by default: every existing install is switched back once, and
  Settings → General → XWayland turns it back on for anyone who wants windows to return to their
  own monitors, with the key-repeat trade-off now in its description.
- A held paste shortcut (Ctrl+V, Ctrl+Shift+V, Shift+Insert, Cmd+V) pastes once, in text fields and
  in terminals, wherever the repeat comes from.

## [1.59.14] - 2026-11-09

### Fixed

- A terminal paste test failed on a slow CI runner: it pasted before xterm had read the program's
  request for bracketed paste. It now waits for xterm's reply to a status query sent after that
  request. v1.59.13's CI stopped there, so 1.59.14 is 1.59.13 with this test fixed.

## [1.59.13] - 2026-11-09 (not released; shipped in 1.59.14)

### Fixed

- A numbered list that starts past 1 keeps its numbers. The MR desk numbers its "Still waiting on
  you" items after the update's own (3., 4., 5.), and every one showed as "1.". The sanitiser
  dropped `start`, and with it a table column's alignment and a task list's checkboxes. The MR
  desk now writes those items as one numbered list, without bullets in front of the numbers.

## [1.59.12] - 2026-11-09 (not released; shipped in 1.59.14)

### Changed

- **Dependencies.** eslint 10.14.0, globals 17.14.0, marked 18.1.2, three 0.187.0 and @types/three
  0.187.0.

## [1.59.11] - 2026-11-07

### Changed

- Each window button in the status bar has a border, so a row of them reads as buttons rather
  than one sentence of titles. The window you are in stays shaded, with a stronger border.

## [1.59.10] - 2026-11-07

### Fixed

- A resident test failed in the 10 minutes before midnight. The next cycle then falls on the next
  day, and the status names it with its day ("Sat 00:06"); the test expected a bare time. v1.59.9's
  macOS build ran at 23:56 UTC, failed there, and nothing was published. 1.59.10 is 1.59.9
  released.

## [1.59.9] - 2026-11-07 (not released; shipped in 1.59.10)

### Added

- The `prune-tests` skill (`.claude/skills/prune-tests/`), to run every few releases. It measures
  the suite one layer at a time, finds where the time goes before looking at tests, and lists test
  files that cover nothing no other file covers. It decides case by case (speed up, move down a
  layer, merge, delete) and requires proof for a deletion. It ends with a before-and-after table.
  The first run's numbers are in `docs/testing.md`.

### Changed

- The testing docs describe the parallel integration run, the e2e budget, the per-run temp root
  and when UI scenarios save screenshots.

## [1.59.8] - 2026-11-07 (not released; shipped in 1.59.10)

### Changed

- The e2e stand-in for `claude` switches to the alternate screen as it starts, as claude does.
  Every prompt sent to a resumed session had waited out `sendPrompt`'s 20 s limit; the composer
  tests went from 29 s to 10 s.
- The two transcript paging races (a stale page after A → B → A, a rejected page) are component
  tests now, about 1 s instead of 17 s of e2e. The component fake's `restore` undoes an override.
  Breaking either guard fails them.
- Two component files that repeated their UI scenario are merged into it, keeping every assertion.
- The e2e suite's test count is a budget (`tests/e2e/budget.json`, 180), checked by an
  architecture test. A new e2e test moves or removes one, or the maintainer raises the budget.

## [1.59.7] - 2026-11-07 (not released; shipped in 1.59.10)

### Changed

- The integration tests run on half the cores instead of one file at a time: 294 s → 103 s. A
  status check waits up to 5 s under load. Each contract run is split into two files. The remote
  contract run leaves out the 7 clause areas it only repeated, worked out from the clause files
  themselves.
- A plain component run audits every UI scenario state but takes no screenshots, except of a state
  that fails. `npm run ui:review` still takes them all. The screenshots were a third of the
  scenarios' time, and about 1,800 PNGs per run.
- Unit and integration runs keep their temp folders under one root per run, removed at the end.
  Tests had left 577 folders (44 MB) behind.
- verify-apiary keeps the newest 10 runs' evidence and removes older runs.

## [1.59.6] - 2026-11-07 (not released; shipped in 1.59.10)

### Changed

- Pushing to `main` now runs the coverage run CI runs (unit and integration, against
  `vitest.config.ts`'s thresholds) and refuses the push if coverage is under them. Three times new
  code went under the floor and only CI saw it, after the push (1.49.0, 1.51.0, 1.59.2).
- `tests/CLAUDE.md` describes the window test bed as it is: mutter on a Wayland session with two
  virtual monitors, not Xvfb and openbox.

## [1.59.5] - 2026-11-07 (not released; shipped in 1.59.10)

### Changed

- The renderer asks which system it runs on in one place, `ui/platform.ts`. A lint rule now keeps
  it there. Component tests run as a Mac wherever they run, so a test that passes on a Mac also
  passes on Linux CI. Twice a test passed on the Mac and failed on CI because it read the machine's
  own system (1.49.0, 1.59.3). The resident shortcut's Linux key (Ctrl+Shift+Space) now has its
  own test.

## [1.59.4] - 2026-11-06

### Fixed

- The release builds the macOS app on GitHub's macOS 26 runner. GitHub retired the macOS 14
  runner, so v1.59.3's macOS build was cancelled before it started, and nothing was published.
  1.59.4 is 1.59.3 released.

## [1.59.3] - 2026-11-06 (not released; shipped in 1.59.4)

### Fixed

- The XWayland setting's UI test now passes on Linux CI. Its "not offered on a Mac" case relied on
  the machine being a Mac; it now sets a Mac browser itself. Nothing changes in the app.

## [1.59.2] - 2026-11-06

### Changed

- Unit tests for the MCP card's state and the window buttons' preview timer. These bring function
  coverage back over CI's 77% floor, which 1.59.1 missed (76.87%). Nothing changes in the app.

## [1.59.1] - 2026-11-06

### Changed

- The window buttons no longer show a number. It was the window's own number, which keeps gaps after
  a window closes (1 and 3). The preview still says "Window 3", to match the sidebar's W3.

## [1.59.0] - 2026-11-06

### Added

- **Window buttons in the status bar, like a taskbar.** With more than one Apiary window open, the
  left end of every window's status bar has a button for each one, on macOS and Linux.
  - **Labels.** Each button is labelled with that window's active tab. The window you are in looks
    pressed, and a minimised one is in italics.
  - **Clicking.** Clicking a button brings that window to the front, from under whatever covers it,
    on any monitor.
  - **Glow.** A button glows as a tab does: blue while Claude works in that window, amber while
    it waits for you.
  - **Preview.** Hover over a button to see a live picture of the window and what it is doing.
- **Window titles.** Each window is now titled after its active tab ("Fix CSV export bug — Apiary"),
  so the system's own window switcher tells them apart too.

## [1.58.0] - 2026-11-06

### Fixed

- **Windows come back on the monitor they were on, at their size, maximised if they were.** Before,
  every Apiary window came back on one screen and had to be moved again:
  - **Wayland.** On an Ubuntu Wayland desktop an app cannot choose where its windows go, so GNOME
    placed them all. Apiary now runs through XWayland there, so it can put each window back. To
    run it as a native Wayland app instead, turn off Settings → General → "Bring windows back on
    their own monitors (XWayland)". Text can look slightly soft on a screen with fractional scaling.
  - **Positions on Linux.** A window's position was never saved on Linux at all.
  - **Maximised windows.** On every platform, a maximised or full-screen window came back as a
    normal one. It now comes back maximised, and unmaximises to the size it had.
- Checked on Ubuntu 26.04's own desktop, GNOME on Wayland with two monitors: `npm run test:windows`.

## [1.57.0] - 2026-11-06

### Added

- **`/mcp` in a chat shows your MCP servers.** Before, `/mcp` only sent Claude a message that
  printed a server count. Now it opens a card over the message box, like Claude Code's `/mcp`
  dialog in a terminal.
  - **What it shows:** each server grouped by where it is configured (local, project, user,
    claude.ai), with its status, its tools and why it failed.
  - **What you can do:** sign in or out, reconnect, or turn a server off and on. You can also
    reload the session to load a server you just added.
  - **Signing in:** "Sign in" gives you the page to open in your browser. When you're signing in from
    another computer (a remote window), paste the address the browser ended on.
  - **Starting the chat:** opening it starts the chat if needed, taking over an idle terminal. A
    terminal where Claude is working keeps the session, and the card says so.

### Fixed

- Typing `/mcp` and pressing Enter no longer runs "Reload session", which mentions MCP servers. A
  command typed in full is now the first row of the "/" menu.

## [1.56.2] - 2026-11-06

### Fixed

- **The chat shows Claude working in the session's terminal again.** The working animation stopped
  while Claude ran a command there, and never came back on its own:
  - Claude 2.1.319 marks a running command with a status Apiary did not know.
  - The chat view only heard a terminal's status when its session changed, not when Claude
    started or finished working.
- **A chat's leftovers no longer sit at the bottom once the session moves to its terminal.**
  - Output only the chat had, such as `/mcp`'s server count, now shows at the time it was
    printed, not below everything the terminal wrote since.
  - The stopped chat's last turn ("Brewed for 0s · done 16:00") no longer stands in for newer work.

## [1.56.1] - 2026-11-06

### Fixed

- **Text between two single tildes is no longer struck through.** A pasted shell prompt such as
  `me@host:~$ … me@host:~# Changelog

All notable changes to Apiary are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

 came out with a line through it. Only `~~text~~` is strikethrough now.

## [1.56.0] - 2026-11-05

### Added

- **Reload session.** Right-click a tab, or type "/" in the chat, and choose Reload session. It
  starts Claude again on the same conversation, so it picks up an MCP server you added with
  `claude mcp add`, or a changed setting. Closing and reopening the tab never did this: the chat's
  Claude keeps running after its tab closes. A chat comes back with its model, mode and effort.
  Reload is refused while Claude is still replying.
- **Open new sessions in the chat** (Settings → General, with "Run sessions as a chat" on). A
  session started with + opens on its Chat tab, with a message box over the new terminal. Your
  first message goes to that terminal, and once Claude has written the session, the tab shows the
  chat. Show the terminal is one click away, for a question Claude asks before it starts.
- **A middle click closes a tab**, as in a browser.
- **Code blocks in a transcript have a Copy button.** It copies the block's text, such as a
  command to run, without selecting the whole line by hand.
- **Copy with formatting**, in the chat's right-click menu. It copies the selection with its
  bullets, numbering, bold and links, for an email or a document, and none of the theme's colours.
  The selection's own list comes with it, even when the selection starts inside a list item.
  Selecting text still copies plain text, as before.
- **The MR Desk numbers its review findings under each MR** (2.1, 2.2, …), blockers first, so you
  can say "post 2.1 and 2.3". It still never posts to GitLab: it gives those findings as comments
  ready to paste, each with where it goes.
- **`apiary --update` updates Apiary from a terminal.** Over SSH, on Linux, it checks for the newest
  release, downloads and verifies it as the update banner does, and installs it with `sudo apt-get`
  (sudo asks for your password in the terminal). It then restarts the Apiary that is running, the
  way it was started: in the background, or on the desktop. `apiary --update --background` also
  starts one in the background when none is running.
- **Opening Apiary on the desktop joins the one running in the background.** On Linux, when
  Apiary was started over SSH with nobody at the desktop, opening it later from the desktop shows
  that Apiary's windows: the same sessions, terminals and chats, still running, as a remote window
  shows them. Before, the launch handed over to the background Apiary, which has no display, and
  nothing appeared. Closing the windows or logging out leaves the background Apiary running.
- **`apiary --install-service` keeps Apiary running on a Linux machine.** It installs a systemd user
  service that runs Apiary in the background, starts it, and turns on linger, so it starts with the
  machine and keeps running after you log out. Your laptop connects to it at any time, and opening
  Apiary on the desktop joins it. `apiary --uninstall-service` removes it.

### Fixed

- **A shell opens for a session started with + after its chat took over.** Stopping the
  session's terminal for the chat dropped the folder the terminal ran in, and the session's shells
  are keyed off that terminal, so "Could not open a shell: Unknown session: new:…" followed.
- **Terminal shows Claude again for a session started with +.** Pressing Terminal after the chat
  started Claude under the session's id, while the tab watched the old `new:…` terminal, so it
  showed an empty screen with a live dot. It now starts under the id the tab shows.
- **`apiary --background` starts on a Linux machine with nobody logged in to the desktop.** It
  exited at once with "Missing X server or $DISPLAY", so neither starting it over SSH nor the remote
  window's "start Apiary there" worked until someone logged in. With no display it now runs with no
  display at all, and serves remote windows as before.
- **Updating an Apiary that the service runs restarts the service.** Both `apiary --update` and
  Install and restart now restart `apiary.service` through systemd, instead of starting the new
  version beside it and leaving the service stopped.

## [1.55.4] - 2026-11-04

### Fixed

- **The Regent words e2e test reads the badge's state and words together.** It read them in two
  calls, and on a busy machine the switch to idle fell between them, pairing "working" with the
  idle badge's empty pill. It failed the v1.55.3 tag push.

## [1.55.3] - 2026-11-04

### Fixed

- **The window-restore e2e test waits for the final layout before quitting.** It waited only for
  two panes in the saved layout, which appear at the split, before the second pane shows its
  session; on a busy machine the quit landed in between. It failed the v1.53.0 and v1.55.2 tag
  pushes once each.

## [1.55.2] - 2026-11-04

### Fixed

- **A session-following e2e test waits for the shell's prompt before typing.** On a busy
  machine it typed into a shell that had not started reading yet, and failed about one run in
  four. It held up the v1.55.1 release.

## [1.55.1] - 2026-11-04

### Fixed

- **Switching a new session to chat stops its terminal Claude.** A session started in a terminal
  keeps its `new:…` terminal id, and the take-over looked for a terminal by the session's id, so
  it found none: the terminal Claude kept running beside the chat, two Claudes on one session.
  Renaming the session in Apiary then typed `/rename` into that stale terminal, whose history
  ended at the first message, and Claude Code filed the rename on a branch off that message. The
  next resume continued from the branch, and the session seemed to have forgotten everything
  after its first message. The take-over and its busy check now find every terminal on the
  session from Claude's own pid files.

## [1.55.0] - 2026-11-04

### Added

- **MR Desk follows your own rules.** Tell it a standing rule ("an MR isn't ready until a full
  E2E run has passed", "don't report CodeRabbit nitpicks") and it keeps it (`mra rules add`),
  applies it every cycle and confirms in one line. "What are my rules" and "remove rule 2" work
  too. It no longer says such a change is outside what it can do.

### Changed

- **The desk's "ready to approve" is MR Desk's full judgement, not only the mechanical checks.**
  Ready means no blockers of any kind: the checks pass, the latest review found none at this
  head, every condition a reviewer set (a full E2E run, a dependency) is met, and your rules
  hold. MR Desk records its verdict for each MR at its head (`mra verdict`), and the desk shows
  it: "ready to approve", "not ready to approve:" with the reasons, or "not judged yet at this
  head (checks pass)" after new commits, until the next cycle judges it.

### Fixed

- **A bare number means the list you saw last.** "For 3, any blockers?" was read against MR
  Desk's own earlier update, though the desk you were looking at (shown by Apiary's Show the
  desk button, which MR Desk never sees) numbered a different MR 3. MR Desk now asks `mra which`
  every time, answers about that MR, and opens with its link and title.

## [1.54.2] - 2026-11-04

### Added

- **Close a tab from the All tabs menu.** Each row has an X (shown on the row under the pointer or
  highlighted) that closes that session's tab, as the strip's own X does. The menu stays open on
  the rest.

## [1.54.1] - 2026-11-04

### Fixed

- **The MR Desk and Regent badges shade on hover**, as Claude usage and the other status bar items
  do, so they read as something to click. A badge that is working or needs you deepens its tint.

## [1.54.0] - 2026-11-03

### Changed

- **Electron 45** (from 44.10). `better-sqlite3` and `node-pty` load their N-API prebuilds
  unchanged.
- **chokidar 6** (from 5) for the session watcher.
- Saved pairing codes (remote access) are encrypted and read through Electron's async `safeStorage`
  calls, since 45 deprecates the synchronous ones; a code whose keychain key has rotated is
  encrypted again when it is read.
- The minor-and-patch group: electron-updater 6.8.11, electron-builder 26.18.0,
  @eslint-react/eslint-plugin 5.28.8, @vitest/eslint-plugin 1.6.28, dependency-cruiser 18.7.0,
  knip 6.43.0, markdownlint-cli2 0.24.0, typescript-eslint 8.72.0. Replaces Dependabot PRs #26,
  #27 and #28.

### Security

- `re2js` is held at 2.8.7 or later (an override under markdownlint-cli2): markdownlint 0.42
  brought in 2.8.6, which has a quadratic-time lookbehind (GHSA-gg6h-894w-4m9c).

## [1.53.3] - 2026-11-03

### Fixed

- **MR Desk says whether an MR is ready to approve instead of asking you.** In its list, an MR
  waiting on you with nothing new to review read "ready to approve?". `mra desk` now gives the same
  verdict as `mra ready`: "ready to approve", or "not ready to approve:" with the reasons (pipeline
  failed, your threads unresolved, merge conflicts, still a draft).

## [1.53.2] - 2026-11-03

### Fixed

- **A folder's "+" menu is no longer covered by its path card.** Moving the pointer from "+" to the
  menu ("New Claude session here", "New worktree…") counted as hovering the row again, and the
  folder's path card opened on top of the menu. No hover card opens while a context menu is open,
  and opening one closes any card already up.
- **The folder stays highlighted while its "+" menu is open**, with its "+" showing, so it is clear
  which folder or worktree the new session or worktree is for.

## [1.53.1] - 2026-11-02

### Fixed

- **No stuck Tailscale icons in the Dock.** Apiary lists Tailscale hosts by running
  `tailscale status --json`; on macOS that is the Tailscale app's own binary, which can ignore the
  3-second timeout's SIGTERM and stay in the Dock. A timed-out call is now killed with SIGKILL.
- **The e2e suite never starts the real Tailscale.** Every e2e launch sets `APIARY_TAILSCALE_PATH`
  empty (test-only, ignored when packaged). Under the suite's fake `HOME` each launch had left a
  hung Tailscale process with a Dock icon behind.

## [1.53.0] - 2026-11-02

### Added

- **Collapse a pane sideways.** A full-height pane with a pane beside it has a "Collapse this pane"
  button at the right end of its tab strip. Collapsed, it becomes a thin rail with an Expand button
  and one dot per tab (click one to expand the pane on that tab), and the panes beside it take its
  width; expanding gives it back exactly the width it had. One pane in a row always stays open.
  When a session in a collapsed pane is working or waiting on you, the whole rail glows, with
  waiting on you shown first. Opening a session into a collapsed pane expands it, and the collapse
  is kept with the window's layout.

## [1.52.2] - 2026-11-02

### Fixed

- **A resident no longer loses messages.** When MR Desk started a review in the background and
  said "I'll post the update when it finishes", the update it wrote when the review finished never
  reached the chat (Claude starts that turn on its own, and Apiary dropped output from a turn it had
  not started). It is now kept and shown, and the badge says "New update" unless the resident set
  its own attention. Messages reach every window with the popup open.
- **The badge says what background work is running.** While a resident waits on a background
  review or command, its pill shows the task ("Waiting on 1 background task" or the task's own
  words) instead of nothing, and `apiary_status` lists the tasks. A scheduled check still runs
  alongside them.

## [1.52.1] - 2026-11-02

### Fixed

- **A resident's popup no longer steals your typing.** With the popup open, typing in a session's
  message box moved the cursor into "Ask MR Desk…" whenever the resident updated. The popup's box
  now takes focus only when you open it or pick an example.
- **The resident badge's count, ring and dot are whole.** The count bubble was cut off at the top
  of the status bar, the ring's edge looked jagged, and the unread dot showed as a half dot outside
  the ring.

### Added

- **Resident popups copy on select and take images.** Selecting text in a resident's chat copies
  it, as the session chats do, with the same right-click Copy. Paste or drop an image into the
  message box of MR Desk or Regent to attach it.

## [1.52.0] - 2026-11-02

### Fixed

- **MR Desk: never approves the wrong MR.** `mra approve` now takes only an MR's `!iid` and refuses
  a list number, because numbers change between updates: "1. approve" approved !1559 when !1570
  was meant. When an approval names a number, the desk names the MR it thinks is meant and asks
  you to reply `approve !<iid>`.

### Added

- **MR Desk: approve when green.** "If the pipeline is green, approve it" is now kept by `mra`
  itself (`mra approve !<iid> --when-green`), pinned to the head you were shown. Each cycle
  approves it once the pipeline passes at that head and no new comment sets a condition, or drops
  it and says why if the head moves or the pipeline fails.

### Changed

- **MR Desk** posts a review's result as soon as it finishes, even after the turn that started it,
  and no longer talks about its notes or state files.

## [1.51.1] - 2026-11-01

### Changed

- **Agent worktrees: cheaper disk, and cleared after a release.** The agent-orchestration guide now
  says to clone `node_modules` copy-on-write (6 seconds, about 40 MB of real disk) when a
  worktree's lockfile differs from main's, to delete a branch's `ui-review/` when it is done, and
  to remove each package's worktree and branch once its release has published (`-D`, since
  releases are squash-merged).

## [1.51.0] - 2026-11-01

### Added

- **Install and restart.** The update banner installs the new version and restarts into it, on
  macOS (an unsigned build) and on Ubuntu (a `.deb`). Download stays beside it for doing it by hand.
  - **The password.** When `sudo` needs your password, the banner asks for it. It is passed to
    `sudo` on stdin only, and is never saved, logged or sent anywhere else. A wrong one is said so,
    with the field ready for another try.
  - **Ubuntu:** the checked `.deb` is installed with `apt-get` while Apiary runs, then deleted, and
    Apiary starts again. When it was started with `systemd-run --user`, the new instance gets a unit
    of its own, so it outlives the old one and an SSH logout.
  - **macOS:** a helper takes over once Apiary quits. It swaps the new `Apiary.app` in wherever
    yours is installed, clears its quarantine (`xattr -cr`), deletes the `.dmg` and opens Apiary
    again. If anything fails, the old app is put back, the `.dmg` kept, and the next start says why.
  - **A failed install** keeps the download and offers Try again, Show in folder or the install
    command.
- **A remote window updates the work machine.** Its banner shows that machine's update, and Install
  and restart (with that machine's password) installs it there; the window reconnects to the new
  version.

### Security

- **The password for an update crosses the paired, encrypted remote connection** to reach the work
  machine's `sudo`, and is logged on neither side. A paired machine could already run commands
  there through its terminals, so this adds no new power
  ([remote access](docs/proposals/2026-10-10-remote-access.md)).
- **Test hooks stay out of releases.** A packaged build reads the `APIARY_*` test hooks only when it
  is marked as a test build; a test and a release step check that no release carries the mark.

## [1.50.0] - 2026-10-31

### Added

- **A remote window shows the work machine's status bar.** A window onto another machine shows
  that machine's Claude usage and its residents (Regent, the MR desk). Their chats, actions and
  permission answers act on that machine, and a session one of them opens appears in that remote
  window. The usage consent names the machine it asks for. A resident's folder there is chosen with
  the in-app folder browser.
- **Settings in a remote window opens on the work machine,** with a `‹host› | This Mac` switch, and
  the title says which machine you are changing.
  - **What the work machine's view covers:** sessions, search, sidebar, terminal, plugins, accounts,
    residents, updates and diagnostics. You can add and turn on Regent on the work machine from
    home.
  - **What stays this Mac's:** themes, pets, animations, the title bar and spelling, because they
    are about the screen you are looking at.
  - **Remote access** shows its state but cannot be turned off from the window that runs over it.

### Security

- **A paired home machine can now drive the work machine's residents,** including answering their
  tool permissions. Every call still goes through the work machine's own checks, and no file path
  crosses the connection
  ([remote access](docs/proposals/2026-10-10-remote-access.md)).

## [1.49.0] - 2026-10-30

### Added

- **Regent: a chief of staff over all your Claude sessions.**
  - **Enabling it.** Turn it on in Settings → Residents. A gold bee then sits in the status bar, to
    the left of Claude usage.
  - **Asking it.** Click the bee, or press ⌘⇧Space, to open a small chat panel. You can move and
    resize the panel, and it closes only with its X. Ask it things like "open the session for
    !1175", "bring up the session where we designed the API interface", or "what auth did we design
    between core and wildobs?".
  - **What it does.** It finds the right session, opens it in the pane you last used (or jumps to the
    tab if it is already open in any window), or answers from what those sessions say. The sessions
    it used appear as chips you can click to open.
  - **The bee.** It breathes while idle. While working it swirls in a golden halo and grows into a
    pill that says what it is doing ("Searching sessions", "Reading API auth"). A dot tells you an
    answer arrived while the panel was closed.
  - **History.** The conversation is kept across restarts.
  - **From the search box.** ⌘↵ in the sidebar search box asks Regent the same question.
  - **A normal Claude session underneath.** Beyond your sessions, Regent can use everything a normal
    Claude Code session can: the shell (so `glab` and `gh`), the web, your own MCP servers and
    skills (so it can search or create tickets).
    - It asks the way chat mode does, with the same permission modes (Auto by default).
    - A request waiting for you shows as Allow / Deny in its panel.
  - **It knows its own state.** It can tell you how far the digest has got.
  - **Matches only when you look something up.** The possible-match cards appear only for a
    message with a reference (`!1175`, a ticket, a link) or a lookup ("open", "find", "where did
    we…"), so a follow-up like "can you check it now?" shows none.
- **What Regent knows.** Apiary now indexes two things about every session:
  - **References.** It indexes the references each session mentions: MR and issue numbers, ticket
    keys, and GitLab, GitHub and Jira links. Pasting an MR or ticket link into the sidebar search
    finds the session that mentioned it, Regent or not.
  - **Topic digests.** During Regent's hours, a cheap model (Haiku by default) writes short topic
    digests of every session, including the separate subjects inside one long session.
    - It works through your whole history newest first, then keeps up as sessions change. A
      lookback setting (days, weeks or months) limits it to recent sessions.
    - It pauses when your 5-hour usage passes a level you choose (70% by default).
    - The digests are kept apart from the search index, so rebuilding search never spends that
      quota again.
- **Settings → Residents.** You can:
  - rename Regent;
  - choose its chat model and its digest model;
  - set its days and hours (9 to 6 on weekdays by default; outside them it still answers, but does
    no background work);
  - see how far the digest has got;
  - clear its chat history;
  - start the digest over.
- **The MR desk: a second resident for the merge requests you review.** It is the GitLab MR agent
  (gitlab-mr-agent), now part of Apiary.
  - **The cycle.** Every 15 minutes in its hours it:
    - reviews new MRs (with Opus, nothing posted to GitLab);
    - checks whether your review threads were addressed, and resolves only your own;
    - says which MRs are okay to approve, most urgent release first.
  - **The honey pot.** It sits in the status bar, and its dipper stirs while it works. When MRs wait
    on you, it pulses and shows a count, and its pill says what is waiting.
  - **Right-click actions.** Show the desk and Stats run instantly, without a model, as do Check my
    MRs now and Mark the backlog as seen.
  - **Setup.** Set its GitLab project and choose your local clone in Settings. It needs `glab`
    (logged in) and Python 3.
- **Right-click any resident** for Open chat, its own actions, Turn on/off and Settings.
- **A resident always says what it is doing.**
  - **Words for every step.** Running a command ("Running mra prompt 1559"), a helper
    ("Helper: reviewing !1559"), searching the web, editing a file, thinking or writing all show in
    the badge's pill and as a working line with the busy animation at the end of its chat. A
    working resident never shows an empty pill.
  - **Hover the badge** to see what the resident is, what it is doing now, what it needs from you,
    its next check and any setup it is missing.
- **The MR desk's checks are visible and settable.** Its Settings card has **Check every** (5 to
  60 minutes), the time of the next check, and **Check now**. The desk itself knows its schedule,
  so it can tell you when it will next look. Its GitLab project can be pasted as a URL, including a
  self-hosted GitLab's.
- **Built for more than one resident.** Regent is the first kind of resident agent. Each resident
  has its own name, schedule, model, private folder for its history and notes, and look. It acts on
  Apiary only through tools that Apiary serves on this machine:
  - finding sessions, reading part of one, listing open tabs, opening a session, and its own notes;
  - each resident has its own token, and the token decides which of these tools it can see;
  - no tool takes a file path.

  A future resident, such as a GitLab MR agent, is a new kind with its own tools
  ([ADR-0021](docs/adr/0021-resident-agents-get-tools-over-a-token-scoped-local-mcp-server.md)).
- **A list of all of a pane's tabs.** A button at the end of each tab bar opens it.
  - **Jumping.** Click a row to jump to that tab.
  - **Reordering.** Drag rows, or use Alt+↑/↓, to reorder the tabs.
  - **Filtering.** A filter appears when a pane has more than 8 tabs.
- **A taller status bar, if you want one.** Right-click the status bar to choose its size:
  - **The sizes:** Compact (as before), Comfortable or Tall. Or choose **Resize by dragging** and drag
    its top edge, or use ↑/↓. It is saved on this machine and applies to every window.
  - **Comfortable** makes the words and icons larger.
  - **Tall** puts things on two lines: the usage meter shows the account over its limits, and a
    resident's pill shows its name over what it is doing.
  - **Room for the words.** In the larger sizes a resident's pill shows more of what it is doing,
    as far as the window's width allows.
  - **Crisp icons.** The bee and the honey pot are drawn at each size, never scaled, so they stay
    crisp.
- **A resident's chat never covers the status bar.** It stays above the bar at every size. That
  holds when you change the bar's size, while the bar grows for a working resident, when you drag
  the chat down, and for a position saved against a thinner bar. A long activity in its header has
  the full text on hover.
- **Every action you start shows that it is happening.** Choosing a resident's action shows your
  request in its chat at once, with the busy animation and words for what it is doing ("Reading the
  desk", "Counting last week's MRs", "Checking your MRs"). The same words show in the badge's pill
  until it is done. Check now in Settings says "Checking…" while it runs, and turning a resident on
  says "Starting".
- **Regent lives at rest.** When idle, the bee beats its wings now and then, twitches its antennae
  and bobs gently. Each motion repeats at its own pace, so it rarely does the same thing twice in a
  row. The honey pot now bubbles on its own rhythm as well. All of this holds still when animations
  are reduced.
- **Bigger icons in a tall status bar.** From 44 px, the bee and the honey pot grow with the bar,
  up to 50 px at its tallest, and are still drawn crisp at each size. From 58 px the bar's text is
  a little larger too.
- **Menus line up.** In a menu with ticks, a plain item's label now lines up with the ticked items'
  labels.

### Changed

- **Dependencies.**
  - **Build:** electron-vite 6 (from 5).
  - **App:** Electron 44.10, React 19.3.1, electron-updater 6.8.10 (more reliable differential
    updates), DOMPurify 3.4.17, marked 18.1.1 and js-yaml 5.5.
  - **Tooling:** ESLint 10.13, typescript-eslint 8.71.2, Playwright 1.64.1, knip and commitlint.
  - **The error fallback** now resets when its key changes during render instead of after it,
    which is what the new React lint rule asks for.

### Security

- **minimatch 11.0.3** for Apiary's own glob matching and ESLint's
  ([GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), a denial of service
  from crafted glob patterns). None of the app's shipped dependencies use minimatch.
- **The audit gate can allow an advisory in build tooling only.** The gate still fails if that
  advisory reaches a shipped dependency, or after its review date. The minimatch advisory is
  allowed this way until 2026-12-15, for electron-builder's packaging tools, which have no fixed
  version.

## [1.48.2] - 2026-10-29

### Fixed

- **A tab-arrow test that failed on CI's slower runner.** It clicked "next" as soon as the strip
  started moving. Each click scrolls smoothly from wherever the strip is, so ten rapid clicks
  restarted one another and never reached the end. The test now waits for each page's scroll to
  finish. The arrows themselves are unchanged.

## [1.48.1] - 2026-10-29 (not released: CI failed on the arrow test above; shipped in 1.48.2)

### Added

- **Arrows scroll the tab bar** when it has more tabs than fit. They appear at both ends of the tabs,
  each disabled at its own end, and a click brings most of a strip's width of hidden tabs into view.
  Holding a dragged tab over one scrolls too, so a tab can be dropped past the ones in view. Tabs
  fade out at an edge that hides more. The hairline scrollbar was the only way to reach hidden tabs
  with a mouse, and grabbing it usually picked up a tab instead. The arrows take their room from the
  tabs alone, and a strip too narrow for them and a tab (a stacked pane in a small window) does
  without them. The wheel scrolls the bar in either case.

## [1.48.0] - 2026-10-27

### Added

- **`/btw` asks side questions without interrupting Claude.** In a chat, `/btw <question>`, or `/btw`
  from the "/" menu, opens a "Side question" thread over the message box. Follow-ups go in the
  thread's own box, so they stay in the thread and never reach the chat, and each carries the
  thread's earlier answers. The thread is answered from the conversation so far, but apart from it:
  nothing is sent to the chat, so it works while Claude is mid-turn, and none of it becomes part of
  the session. Escape (inside the thread) or × closes it, `/btw` alone brings it back as it was left,
  after a restart too, and the bin clears it. Claude Code's own `/btw` is not available in a chat's
  stream-json mode, so Apiary answers it with a forked, unsaved `claude` that has no tools and runs
  under the session's account. In a terminal session the message goes to the terminal, where Claude
  Code's own `/btw` works.
- **The mouse wheel scrolls the tab bar sideways** when it has more tabs than fit, as VS Code's does.

### Changed

- **An unsent message stays with its session.** What you typed and did not send is still there after
  switching to another tab and back, and in another window when you drag the tab there. Each session
  keeps its own; sending it clears it. Pasted images are not kept, only the text.

## [1.47.8] - 2026-10-26

### Added

- **A daily security audit of `main`** (`.github/workflows/audit.yml`): the same gate CI and the
  release run, once a day, so an advisory published between releases is known within a day, not
  when the next tag fails CI. Three releases in a row were stopped that way, and in 1.47.7 two of
  the advisories were in what the app ships. While the audit fails, it keeps one open GitHub issue,
  labelled `security-audit`, listing the advisories. It comments only when that list changes, and
  closes the issue once the audit passes.

## [1.47.7] - 2026-10-26

### Security

Advisories published since 1.47.5. The audit gate caught them before 1.47.6 could ship.

- **Electron 44.9.3**, for GHSA-jr5w-w6x2-84p9 (high), fixed in 44.9.1. Electron is the app's own
  runtime, so this one reaches you.
- **DOMPurify 3.4.17**, for GHSA-cg2g-xh64-v4q7 (critical), GHSA-mrv2-3pqr-j5jr (high) and
  GHSA-c6gr-qvv4-5v3f (low). The chat uses it to clean the Markdown it draws, so this one reaches you
  too.
- **zod 4.6.7** (GHSA-mrhx-c7xc-m3w5, high), **undici 6.29.1** (GHSA-xjj6-f33q-929c, high) and
  **fast-uri 3.1.9** (four advisories, moderate and low). These are reached only through the lint
  tools and the build (knip, the React lint rules, node-gyp, electron-builder), never by the app.
- **The audit allowlist is empty.** The braces and sprintf-js advisories it held are no longer
  reported, so their entries were removed, as the gate requires.

## [1.47.6] - 2026-10-23 (not released: the audit gate failed on advisories published since 1.47.5; shipped in 1.47.7)

### Fixed

- **A tab no longer shows Claude working when it is idle.** A background command counts as running
  until its "finished" notification, and Claude Code often only queues that notification and never
  delivers it, when the session moves on or ends first. The task then looked as if it ran forever,
  and its tab kept spinning. A queued notification now ends the task too.
- **A subagent's report that arrives while Claude is working is folded too.** Claude Code records a
  report that arrives mid-turn differently, as a queued message, and 1.47.2's fold missed that form.
  It also drops the "[Subagent hand-back] The text below is the final report…" preamble, which is
  addressed to Claude, and shows the report itself.

### Changed

- **A long command output is folded to its first line**, such as `/compact` followed by pages of a
  plugin's hook output. The line opens the rest; a short one shows as before.

## [1.47.5] - 2026-10-22

### Security

- **Vitest 5.0.5** (all its packages together), for GHSA-p458-7748-mcp3, published after 1.47.4 was
  tagged: a Vitest dev server could serve files it is meant to refuse, such as `.env`, private keys
  and `.git`. It is a dev and test tool and is never in the app. The audit gate failed CI on it.

## [1.47.4] - 2026-10-22 (not released: the audit gate failed on a new Vitest advisory; shipped in 1.47.5)

### Fixed

- **Code shows `===` as three equals signs.** A theme's code font can be Fira Code or JetBrains
  Mono, whose programming ligatures drew `===` as one long bar that read as "≡", `!=` as "≠" and
  `->` as an arrow. The chat now shows code exactly as written; ordinary ligatures such as "fi"
  stay. The terminal already did.

### Changed

- **A skill's instructions are folded** like a subagent's report: when a skill loads, its pages of
  instructions show as one card, "Skill · <name>", with the skill's title, and its header opens it.
  Before, they filled the chat as if you had written them.

## [1.47.3] - 2026-10-21

### Security

- **markdown-it 15.0.3**, for three advisories published after 1.47.2 was tagged: GHSA-r7fv-28h4-cvq7,
  GHSA-gfr2-rv44-r23c and GHSA-vfgh-jcmw-g37q, each a quadratic-time denial of service. It is only
  reached through markdownlint-cli2, a dev tool run on this repository's own Markdown. It is pinned
  by an override, since the markdownlint-cli2 that ships it (0.24.0) was published only hours earlier.
  The audit gate failed CI on them, as it should.

## [1.47.2] - 2026-10-21 (not released: the audit gate failed on new markdown-it advisories; shipped in 1.47.3)

### Fixed

- **Stop always stops the working line.** Apiary marks a chat busy the moment a message is sent,
  and only Claude's end-of-turn clears it. A message Claude took in without starting a turn left the
  chat busy with nothing running, and Stop could not clear it: with no turn to stop, Claude answers
  an interrupt and says nothing more. Stop now ends such a turn itself a moment later, as Claude's
  own end would, and still sends any message held for it.

### Changed

- **The tab in front is marked more quietly.** 1.47.1's bar under the name crowded the name and
  drew more attention than it. Now a quiet tab in front has a soft line along its own bottom edge,
  and a glowing one has the bottom of its glow lit brighter, with no line of its own.
- **A message from another Claude session, such as a subagent's report back, is labelled and
  folded.** It says which agent sent it and shows the report itself, without the framing around it.
  A long one is folded to its first line, so scrolling back past a few no longer takes pages; its
  header opens it.

## [1.47.1] - 2026-10-20

### Fixed

- **The tab in front is marked even beside a working tab.** A running tab's glow and a waiting
  tab's ring outshone the quiet chip that marked the tab in front, so the glowing tab beside it
  read as the one in front, and a reply could go to the wrong chat. The tab in front now also has
  a bar under its name, in the text colour, which no status uses. It shows with the glow when the
  tab in front is the running one.

## [1.47.0] - 2026-10-20

### Added

- **Choose the working animation**, the mark beside "Claude is working" (Settings → Themes →
  Working animation, each shown live):
  - **Orbit**, the three planets of Claude's app: they circle on an orbit that rocks between
    edge-on, where they pass in front of one another, and open, where they make a triangle. The
    near ones are larger. Measured frame by frame from a recording of Claude's iOS app.
  - **Comet**, the same orbit, quicker, each planet trailing a fading tail.
  - **Atom**, three electrons on crossed rings, at different speeds, round a faint nucleus.
  - **Spark**, Claude Code's own glyph, as before and still the default.
- **Choose its colour**: Claude's orange, the theme's accent, monochrome, or the theme's palette
  (a colour per planet; the spark drifts through them). The words beside it take the colour too.
  Each animation lists the colours it offers.

### Changed

- **The working line no longer re-renders eight times a second.** Every animation, the spark
  included, moves in CSS; the line's own clock ticks once a second for the elapsed time. Under
  reduced motion each animation is a still frame.

## [1.46.10] - 2026-10-20

### Fixed

- **Every rename opens with the name selected**, so typing replaces it: a folder group, an
  account and a theme opened their rename with the caret at the end, where only a session title and
  (since 1.46.9) a terminal selected it. A new-worktree step opened on a name already typed does the
  same. The field the person asked for is focused by one helper, which now also selects its text,
  so a new rename field cannot leave it out.

## [1.46.9] - 2026-10-20 (not released; shipped in 1.46.10)

### Fixed

- **The chat view shows Claude working in the session's terminal.** A session started in its
  terminal and then viewed as a chat showed the replies arriving but no working line, so it looked
  idle. The line now shows while Claude works there, timed from when the turn began; it leaves out
  "esc to interrupt", which stops a chat turn, not a terminal's.
- **Renaming a terminal no longer widens the terminal list.** A list fitted to its names grew to
  the rename field's default width (about 20 characters) the moment a rename began.
- **Renaming a terminal selects its whole name**, so typing replaces it, as renaming a session does.

### Changed

- **The terminal list highlights the terminal in front as the sidebar highlights the selected
  session**, with the same fill and corners, instead of a raised chip with a shadow. Its close button
  is hidden while a terminal is being renamed.

## [1.46.8] - 2026-10-19

### Changed

- **GitHub actions.** actions/setup-node 7.1.0, actions/upload-artifact 7.0.2 and
  actions/download-artifact 8.0.2.

## [1.46.7] - 2026-10-19

### Changed

- **Dependencies.** @electron/rebuild 4.2.1, @eslint-react/eslint-plugin 5.26.0, @playwright/test
  1.64.0, dependency-cruiser 18.6.0, electron 44.7.0, eslint-plugin-playwright 2.12.1, js-yaml
  5.4.3, knip 6.41.0, marked 18.1.0, playwright 1.64.0, typescript-eslint 8.71.1 and vite 7.3.7.

## [1.46.6] - 2026-10-19

### Fixed

- **The nightly e2e run no longer fails on transcript paging on macOS.** Two tests clicked "Load
  earlier" in a way that first scrolled it into view, and since 1.46.0 that scroll loads the earlier
  page by itself, racing the click. They now press the button without scrolling. Tests only; the app
  is unchanged.

## [1.46.5] - 2026-10-19

### Fixed

- **CI's unit tests no longer time out on the comment-history check.** It parsed every source file
  and took over 5 seconds on CI's two-core runner; it now parses only files whose text could match,
  with the same result. Includes 1.46.4, which did not ship: its CI run stopped there.

## [1.46.4] - 2026-10-19 (not released: CI failed)

### Changed

- **Sessions whose folder is gone no longer show in the sidebar.** A session whose folder was deleted
  (a removed worktree, an agent's temporary folder) cannot be resumed, so the tree and Recent leave
  it out, and a folder left with nothing in it goes too. Search still finds them, marked "folder
  gone", so you can read the conversation. A pinned session, one open in a tab and one still
  running stay where they are.

## [1.46.3] - 2026-10-17

### Added

- **Accounts can be renamed**, the main one included: Settings → Accounts → Rename. The new name
  shows everywhere the account does (the `/` menu, the tab's tooltip, the status bar's usage).

### Changed

- **The account a chat runs under shows only when it is not the default one**, as a small label in
  the message box's bottom bar beside the model. Before, every chat showed its account ("Main")
  above the message box as soon as a second account was added. Hover it for the account's login.
  It gives way in a narrow pane.

## [1.46.2] - 2026-10-17

### Added

- **A second README picture shows remote access.** `npm run screenshot:remote` connects this
  machine's Apiary to the Docker test bed over real SSH and photographs the work machine's window:
  its sessions, a live chat and the `/` command menu. It needs Docker.

## [1.46.1] - 2026-10-17

### Fixed

- **A chat no longer shows old messages below the newest ones.** In a session that had run as a chat,
  a window opened later (a reload, a remote window, or a new window) could show the newest messages
  and then, below them, a block of messages from hours earlier, so the latest replies seemed missing
  until you scrolled up. Messages appeared and then seemed to vanish. The chat keeps its newest 200
  messages, while a window first reads only the newest page of the session file; messages from
  before that page were added at the end. Now only messages newer than what the window shows are
  added. Found from a real session on Ubuntu: its newest page started at 9:57 and the misplaced block
  was 9:40 to 9:47.

## [1.46.0] - 2026-10-17

### Changed

- **Long sessions no longer keep growing Apiary's memory.** A transcript following the newest messages
  now holds the latest 500 to 600 of them; older ones drop out of the window and load back from the
  session file when you scroll up, by themselves as you near the top ("Load earlier messages" is still
  there). Each message held cost about 53 KB of the window's memory, so an agent writing for hours used
  to add hundreds of MB per pane. Nothing is dropped while you are reading further up or searching.
- **A session that is being written refreshes with only what is new.** Each change to a session file
  used to re-read and re-send the newest 200 messages to every pane showing it (about 650 KB a second
  with six agents); it now reads only the lines after the last one shown.

### Added

- The load benchmark samples each window's JS heap and DOM nodes, counts invoke replies, and runs
  without Playwright tracing (its screenshots filled the temp folder on long runs).

## [1.45.1] - 2026-10-17

### Fixed

- **The load benchmark's typing times no longer drift with the clock.** A key's time was taken from
  the window's page-load clock and compared with the test's wall clock; a wall clock adjusted
  mid-run (25 ms, in a container) skewed every later key. Keys are now stamped with the wall clock
  when the window handles them. `docs/perf/2026-10-17-load-benchmark.md` has the before-and-after
  numbers for 1.44.3–1.45.0: with six agents on Linux drawing in software, typing p95 92 → 23 ms.

## [1.45.0] - 2026-10-17

### Added

- **Animations: Automatic, Full or Reduced** (Settings → Themes). Automatic, the default, stops the
  animations that never end (the spinning ring on a running session, the working line's glyph, the
  pulses on tool calls, moving theme effects) when your system asks for less motion, or when
  Apiary is drawing without the graphics card. There they recomposited the whole window on the
  processor every frame, and with six agents running that alone kept typing behind. A running
  session still shows a still three-quarter ring, so it reads as running without moving. On a
  machine whose graphics card is in use nothing changes. Full and Reduced choose for you.

## [1.44.4] - 2026-10-17

### Changed

- **Typing in the message box no longer measures the whole window on every key.** The box now
  grows with its text by itself (up to 40% of the window, then scrolls), where before each key
  forced a layout of everything on screen, streamed replies included. Dragging its top edge and
  double-clicking to fit work as before.
- **A chat update redraws only what changed.** Rows of the conversation draw again only when their
  own content changes, not on every streamed word; the reply being written parses only its last
  paragraph; and following the newest text measures the window once per frame instead of once per
  update.

## [1.44.3] - 2026-10-17

### Changed

- **Chat updates are a fraction of the size, and arrive about 8 times a second instead of 25.**
  A streaming chat used to send its whole state to the window on every update, including the last
  200 messages with full tool results: 160–340 KB each time, several MB a second with six agents.
  Now an update carries only what changed (87–90% less), and streamed text reaches the window
  every 120 ms. A window that opens a chat mid-reply catches up from the next update. Less for the
  window to parse and draw, so typing keeps up while agents stream.

## [1.44.2] - 2026-10-17

### Added

- **A load benchmark you can rerun.** `npm run bench:load` opens Apiary with six chat sessions in
  two windows (or any number you set), starts an agent in each, types into a message box and records
  every process's CPU and memory, the time from each key press to the frame that shows it, dropped
  frames, IPC and the main process's stalls, with optional CPU profiles and a Chromium trace. Agents
  are real Haiku sessions, or recordings of them played back with no tokens.
  `npm run bench:report` compares runs as tables and charts. The findings that started it are in
  `docs/perf/2026-10-17-load-benchmark.md`: under six agents, typing on a Linux desktop drawing
  without its GPU lags because of continuous animations and the chat update stream, not the main
  process.

## [1.44.1] - 2026-10-16

### Changed

- **Source comments cut to the facts the code cannot carry.** About 3,150 comment lines of
  narration and history (version numbers, review ids, "this used to…") are gone from `src/`, with
  the measurements, platform behaviour and reasons kept. No change to how the app behaves: a script
  checked that only comments changed. A test now refuses a comment that cites an Apiary version or
  a review id, and every agent branch gets the same trim before it merges.

## [1.44.0] - 2026-10-16

### Added

- **Hide sessions you haven't used for a while.** Settings → Sidebar → "Hide sessions not used for
  a while" drops sessions older than the number of days you set (30 to start with) out of the
  sidebar. Search still finds them, and pinned, open and running sessions always show. Off unless
  you turn it on.
- **Copy an image from the conversation.** Right-click an image you sent, or one in Claude's reply,
  and choose Copy image. Before, the menu offered only a greyed-out Copy.

### Fixed

- **All your windows come back after closing them one by one on Linux and Windows.** Closing two
  windows by their X a few seconds apart counted the first as closed on purpose, so only the last
  came back. Windows closed within a minute of the last one now all reopen; on a Mac, where closing
  a window never quits, it stays a few seconds. The log now records each window closing and which
  windows a launch restores.
- **Up moves the cursor up a long message before it recalls an older one.** On a message that wraps
  onto a second line, Up from that line recalled the previous message instead of moving the
  cursor to the first line. History now starts only from the first line you can see; Down likewise
  from the last.
- **Panes no longer redraw every few seconds while Apiary is in front.** Each pane re-reads its
  branch on a timer and whenever the window comes forward, and redrew even when nothing had changed.

## [1.43.0] - 2026-10-16

### Added

- **Run a session as another Claude account.** Add your other accounts (work, personal) under
  Settings → Accounts and log in to each once; Apiary keeps each login in its own folder, so
  signing in to one never signs you out of another, and nothing changes for your terminals or VS
  Code. New sessions start in the default account you pick there.
- **Move one session to another account** from the `/` menu (Account: <name>) or the tab's
  right-click menu. The session restarts in place on the same conversation. If Claude is mid-reply
  you are asked first: stop and switch, switch when the reply finishes, or don't switch.
- Each session remembers its account: reopening it, after a restart or from Recent, uses the same
  one, and a fork starts in its parent's account. With more than one account, the tab's tooltip
  and the chat's status line name it.
- **The Claude usage meter follows the session you are in**, showing that account's 5-hour and
  weekly limits ("Work · 5h 64%"). The one consent question covers every account; macOS may ask
  once per account to let Apiary read its sign-in.

## [1.42.1] - 2026-10-15

The first release of 1.42: everything listed under 1.42.0, plus this fix.

### Fixed

- **Clicking a session no longer brings up its hover card over the pane.** Opening a session adds
  it to the Active section, which slides the rows under a pointer that has not moved, and the row
  now under it opened its card over the conversation you were reaching for. A card now waits for
  the pointer to move after a click.
- **A tab's close button stays put when you point at it.** The tab's arrange button appeared on
  hover and widened the tab, so the close button jumped as the pointer reached it and the click
  opened the layout picker instead. The arrange button's room is now kept on every tab.
- **A merge request target branch takes effect at once.** Changed while the session bar was
  already looking up its button, it was lost to that lookup, and the button kept opening merge
  requests against the old branch for up to a minute.
- **On Glass, the pinned prompt and "Jump to latest" are solid**: the conversation scrolling under
  them used to show through.

## [1.42.0] - 2026-10-15 (not released: the release checks failed on the fix above)

### Added

- **Up and Down in the message box go through what you sent**, as in a shell. Up on the first line
  brings back your previous message to that session, again and again further back; Down on the last
  line comes forward, and past the newest the draft you were writing comes back. It reads the
  session's own file, so messages sent from the terminal or another window are there too. With the
  "/" menu open, the arrows still move through the menu.

### Changed

- **The window grows to fit its panes.** Picking a layout with more columns than fit (three in a
  900 px window, say) widens the window, and it cannot be dragged narrower than its panes need.
  The last pane used to run off the window's edge, out of reach.
- **A pane is at least 280 px wide**, what its tab bar and message box buttons need; at 200 px the
  split and mode buttons were cut off.
- **Every tab keeps six letters of its title.** Past that the tab bar scrolls; a crowded bar used
  to squeeze titles to two letters.

### Fixed

- **The model menu stays inside a narrow pane** instead of running past its edge, and the model
  button keeps its name ("Opus 5.5") by dropping the effort label first.
- The window title shows in full on hover when it is cut short.
- **No more blue edge left on a tab after a drag.** Dragging a tab into another pane or window left
  the insertion line it had drawn in its old tab bar, a blue "(" down the left of a tab, until the
  pane was rebuilt.
- **Glass shows at the sides of the conversation again.** 1.41 made the reading surface one solid
  colour to remove a "band" that was in fact this tab marker; the faded edges are back.
- **The background-task line in a narrow pane shows just the count** instead of the first two
  letters of the first task's description; the popup still lists every task.

### Added (for contributors)

- **A release tag waits for CI on its commit.** Pushing a `v*` tag runs `scripts/release-ci-gate.mjs`
  first and refuses the tag until CI has passed on the commit it tags. The release repeats CI's
  checks on Linux, and five tags (1.22.0, 1.26.0, 1.31.10, 1.35.0, 1.41.0) stopped there and
  published nothing.
- **Every UI scenario is also checked at 620 px**, at the width the app widens the window to.
  Scenarios that skipped narrow widths had hidden the defects above; none is exempt.
- **Component tests start with the mouse parked.** The real mouse stayed where the last test left
  it, over a sidebar row, and opened that row's hover card in the next test's fresh app; the
  sidebar hover-card test failed in CI on it.
- **No grandfathered debt in the allowlists.** The last entry (`PluginRegistry`'s four parallel
  maps) is fixed, one record per plugin and one per folder and branch, and an allowlist entry
  marked as debt is now refused: an old violation gets fixed, not listed.
- **UI scenarios run only at the standard widths** (`UiWidth` in `tests/component/ui/review.ts`).
  In 1.41 agents moved scenarios to whatever width made the UI audit pass, and one of the defects
  that hid failed CI. The two scenarios at 700 px are back at the 620 px floor.

## [1.41.1] - 2026-10-14

The first release of 1.41: everything listed under 1.41.0, plus this fix.

### Fixed

- **A lone tab keeps enough of its title to read in a narrow pane.** A working tab's spinning ring
  took room from its title, and a narrow pane squeezed the title to a few letters.

## [1.41.0] - 2026-10-14 (not released: the release checks failed on the fix above)

### Added

- **Claude's questions are asked as questions.** When Claude asks you something in a chat
  (`AskUserQuestion`), the conversation shows a card with each question and its options, instead of
  a permission prompt with raw JSON. Pick with the mouse, the arrow keys or 1–9; "Other…" takes your
  own answer; Skip declines. Your answer goes back to Claude, and the conversation keeps the
  question with what you chose.
- **See what a background task is doing.** The "N background tasks running" line under the
  conversation stays on one row and opens a list of the tasks: what each is, its command, how long
  it has run. Open one to see the end of its output as it runs; a background agent shows its
  latest messages and tool calls.
- **Drag a pet to another window.** Release a pet over another Apiary window and it moves there.

### Changed

- **Three pets in the whole app, each in one window.** A second window no longer shows copies of
  the same pets. A pet stays in the window it was put out in, also after a restart; when that
  window closes, its pets move to the window you used last. Settings → Pets says which window
  each one is in when several are open.
- **One left edge under the conversation.** The working spinner and the status lines below it sit
  on the same column as the conversation's dots.
- The README screenshot shows the current app.

### Fixed

- **A background task Claude stopped no longer stays listed as running.** Tasks ended with Claude's
  stop tool were never taken off the "background tasks running" line.
- **No dark band down one pane's edge on Glass.** The conversation and terminal now have one colour
  edge to edge; they used to thin out at the sides, which over a bright part of the background read
  as a shadow down the left of a pane.

## [1.40.0] - 2026-10-13

### Added

- **Fold a pane away.** Panes stacked above each other get a chevron at the start of their tab bar.
  Folding one shrinks it to its tab bar and gives its room to the pane above or below; in a 2×2
  grid only that column changes. Clicking one of its tabs, or the chevron, brings it back; folding
  the pane that is still open swaps the two. Folds are remembered across restarts.
- **Open in VS Code from the "/" menu** of the message box, under a new "Actions" group: it opens
  the session's folder or worktree, also from a remote window.

### Changed

- **A working session is obvious at a glance.** Its status dot is a glowing spinning ring, and its
  row in Active gets an accent bar. Its tab carries a glow that travels around its edge, so working
  tabs stand out even with the sidebar hidden. A folded pane with a session working inside wears
  the same glow around the whole bar. A session waiting for you holds a steady ring instead.
- **The Shell bar belongs to its pane.** It is now the bottom strip of the pane's own card, not a
  separate bar that read as the header of the pane below. The copy-branch button sits right after
  the branch name, and the space under the message box's bottom row is smaller.

### Fixed

- **Folding the message box folds only that pane's**, not every pane's in the window. Its chevron,
  like a pane's, shows a button outline only under the pointer.
- **The Shell bar's Branch submenu stays inside the window**: near the right edge it opens to the
  left of the menu instead of being cut off.

### Added (for contributors)

- **A shared travelling-glow style** (`[data-glow]` in `styles/05-ui.css`) and `strongestActivity`
  (`shared/activity.ts`), the one rule for which status speaks for several.
- **Pushing a release tag runs the whole e2e suite first** (`.husky/pre-push`), and two e2e tests
  that 1.39 and 1.40 had broken are fixed (the nightly run had been failing since 1.39).

## [1.39.0] - 2026-10-12

### Added

- **A remote window shows the work machine's sidebar as it is at work:** the same groups, pins,
  folder order, collapsed sections and Recent dismissals, and the same "Hide tool calls" choices,
  app-wide and per chat. They now belong to the machine whose sessions they describe, so a change
  made from home shows at work and the other way round. Your existing arrangement moves over on the
  first launch of this version. "Hide tool calls" moved with it: in a remote window, Settings edits
  the work machine's choice.
- **Fold the message box away** with the chevron at the start of its bottom row, to give the
  conversation the room. The model, Send and Stop stay usable; the row shows "Message Claude…", or
  the first line of your draft, and clicking it brings the box back with the cursor in it. The choice
  applies to every pane and is remembered.
- **Pin and Unpin from a session's right-click menu**, wherever the row is: the tree, Pinned, Recent,
  Active and search results.

### Changed

- **A Chat | Terminal toggle in the tab bar** replaces the row of Chat, Terminal and "Resume in
  terminal" buttons, and the folder path moved into the title's tooltip, so each pane's header is one
  row instead of three. With no terminal running, the Terminal side resumes the session in one
  (waiting for Claude to finish first if the chat is busy, as before).
- **Every message shows its time**, yours and Claude's, not only the first message in each minute.
  On Claude's replies the time sits at the end of the first line, so it costs no extra line.

### Fixed

- **The effort level is back in the model picker** for a 1M-context model: the pill reads "Opus 5.5
  Medium" again and the menu has the effort scale, now drawn like the VS Code extension's.

### Added (for contributors)

- **Library state** (`shared/libraryState.ts`, `main/library/`): one registry of the preferences a
  remote window mirrors; a new one is one entry ([library-state](docs/architecture/library-state.md)).
- **The Stop hook shows that a branch's tests fail without its change**, by running them against the
  base's code in a throwaway worktree (`.claude/hooks/testsFailOnBase.mjs`).
- **`maintain-verify-apiary`**, an audit pass that keeps the verification skill's feature map true,
  and `run-agent.sh` can start an Opus agent.

## [1.38.0] - 2026-10-11

### Changed

- **Compact and roomy themes now space the whole app evenly.** Paddings, gaps and the space inside
  controls follow the theme's density everywhere. Before, about 275 spots used fixed pixel sizes and
  stayed put while the rest scaled. At the normal density nothing moves.
- **A field you open takes focus straight away**, even if another text box had it a moment before:
  renaming a group or a terminal, the steps of the new-worktree dialog, saving a theme, talking to a pet.

### Fixed

- **Remote access says when it cannot start.** If another Apiary on the same computer already serves
  remote access, Settings → General shows it under the switch, instead of the switch staying on while
  nothing listened. A copy of Apiary started in the background that cannot serve now quits instead of
  running invisibly. It also no longer takes the socket from the Apiary already using it.
- **Clicking an Active row for a tab in this window selects it**, including in a remote window. A row
  for another of the work machine's windows says it opens on that machine's screen.
- **A chat test no longer hangs on a slow machine** (it blocked the first 1.37.1 release run).

### Added (for contributors)

- **All grandfathered lint debt is fixed, and the baselines are empty:** 311 ESLint and stylelint
  suppressions, 51 layer violations, 89 unused exports and 18 unstyled classes. A new test
  (`baselinesEmpty`) keeps the baselines empty, so grandfathering is a deliberate decision.
- **Design tokens for spacing, list rows, icons, icon buttons and dots** (`styles/00-tokens.css`),
  plus a check that a box never mixes a density-scaled side with a fixed one (`cssBoxesScaleTogether`).
- **Every oversized function is split** (`App.tsx` from 852 to under 300 lines), and cross-feature
  imports go through each feature's `index.ts`.
- **Lint also rejects** a stylelint disable that suppresses nothing, and a module imported on more
  than one line.

## [1.37.1] - 2026-10-11

### Fixed

- **A dropped remote connection reconnects whatever name you connected with.** It only did when
  that name matched the work machine's own host name, so connecting to `work-box.tailnet.ts.net`
  or an `~/.ssh/config` alias left the window disconnected for good.
- **Connecting twice to one host at once** (the menu and the dialog) no longer opens two sets of
  windows, and no ssh is left running after you quit.
- **Turning remote access off quickly after turning it on** can no longer leave the work machine
  listening, and a failed start no longer blocks the next one.
- **A plugin's link in a remote window opens in your browser at home**, not on the work machine's
  screen, and an Active row of another work-machine window no longer raises it there.
- **A remote window you reload still shows its connection banner** and its Reconnect button.
- **Escape during a slow connect** no longer loses a failure: it arrives as a notification.
- **A crash inside the folder browser** shows a dialog you can close, and the session you were
  starting no longer waits forever.
- **"Start Apiary and connect" on a machine with remote access off** no longer leaves an Apiary
  running there with no window. A background-started Apiary quits when there is nothing to serve.
- **The pairing code is always checked when it is on.** A wiring mistake could have skipped it;
  the server now cannot be built without it.
- A refused connection is closed at once, and the server reads only the handshake before a hello.
- A late probe no longer overwrites a newer host status; the folder browser's dimmed text is dimmed.
- Screen readers no longer re-read the reconnect banner at every attempt; the pairing field takes
  focus when it appears.

### Added (for contributors)

- **Checks for the mistakes 1.37.0 made**, each proven against the shipped code:
  - everything handed to the IPC registrar is required (`ipcDepsRequired`), and the contract
    loopback builds remote access with the app's own factories;
  - a handler that acts on the screen (`shell`, `dialog`, `clipboard`, `BrowserWindow`) is never
    scoped `remote` (`remoteScopes`);
  - every CSS variable used is defined (`cssVarsDefined`);
  - the Stop hook runs shellcheck and the markdown checks, and a test keeps it in step with
    `npm run lint` (`stopHookCoversLint`).
- Remote contract clauses now fail when the code under them returns nothing, and the fake emits
  `remoteHostsChanged` as main does.

## [1.37.0] - 2026-10-10

### Added

- **Remote access: use your work machine's Apiary from home, over SSH**, the way VS Code Remote-SSH
  works.
  - On the work machine, turn on Settings → General → **Allow remote access over SSH**.
  - At home, choose File → **Open Remote Session** and pick a host, or **Other Host…** to type one.
    Apiary connects with your own SSH keys and `~/.ssh/config`. A window opens with the work
    machine's sessions, terminals and chats, in your home machine's theme.
  - Hosts are found in your `~/.ssh/config`, your recent connections and Tailscale. Each is checked
    and shown as ready, remote access off, not running, login refused or unreachable.
    When Tailscale refuses the user name, the dialog says to connect as `user@host` or add a `User`
    line to `~/.ssh/config`.
  - Sessions and terminals are shared live, but each side arranges its own tabs, so the two screens
    never fight. A title-bar badge names the host.
  - A dropped connection shows a banner and reconnects on its own after 1, 2, 5, 10 and then every
    30 seconds. Terminals and chats pick up where they were.
  - **If Apiary is not running on the work machine**, the dialog offers **Start Apiary and connect**.
    It starts Apiary there in the background, with no window, then connects.
  - **Open in VS Code** from a remote window opens the folder with
    `code --remote ssh-remote+HOST`. This needs VS Code's Remote-SSH extension at home; without it,
    VS Code shows its own error.
  - Choosing a folder from a remote window browses the work machine's folders. Your home machine
    sees names only, never paths.
- **The work machine shows who is connected**, and **Disconnect all…** closes every connection and
  turns remote access off.
- **An optional pairing code** on top of SSH. Once set, a home machine must enter it once; it is kept
  in the system keychain.

### Security

- Remote access is off until turned on. The work machine listens only on a Unix socket in
  `~/.apiary` (folder 0700, socket 0600), reached through an SSH tunnel; nothing listens on the
  network. ssh runs with `BatchMode` and `StrictHostKeyChecking=yes`, so an unknown or changed host
  key fails rather than asking.
- Pairing codes are compared in constant time and wrong guesses are rate-limited.

### Notes

- Tested over a real tailnet, including Tailscale SSH (`tailscale up --ssh` on the work machine):
  hosts are found, and Apiary connects with no key, by tailnet identity. Not tested: an SSH rule in
  "check" mode that asks for a browser re-login at connect time, which Apiary cannot show.
- On Linux, starting Apiary on the work machine is best effort (`systemd-run --user`).
- A packaged Apiary now runs once per user: a second launch brings the running one forward.

### Added (for contributors)

- **A Docker SSH test bed** (`npm run test:remote`): a Linux container running sshd and Apiary,
  connected to from this machine's Apiary. It refuses to build below 15 GB free disk and cleans up
  only its own labelled images.
- **The UI audit flags a hover card left open over a modal** (`popup-over-modal`).
- **The test bed can join a real tailnet** (`npm run test:remote:tailnet`): the container signs in as
  an ephemeral node, and Apiary connects to it over Tailscale, through the container's own sshd and
  through Tailscale SSH.

## [1.36.0] - 2026-10-10

### Changed

- **Find in a transcript starts at the newest match and walks back in time.**
  - Typing a search jumps to its most recent use ("6 of 6"), not the oldest.
  - Enter or ↑ moves to the older match; Shift+Enter or ↓ to the newer one.
- **"Show tool calls" in the "/" menu is a toggle switch**, like VS Code's settings rows. Clicking the
  row or pressing Enter flips it, and the menu stays open.

### Fixed (tests)

- **A sidebar session is clicked by its folder-tree row.** Once a session was open, the Active
  section could also list it, depending on timing. The tests' helper then matched two rows and
  failed now and then: `renameSession`, `spellingMenus` and others.

### Added (for contributors)

- **A feasibility proposal for remote access** (`docs/proposals/2026-10-10-remote-access.md`): using
  a work machine's Apiary from home over SSH.

## [1.35.2] - 2026-10-10

### Fixed (tests)

- **The nightly end-to-end run passes on CI again.**
  - The folder-card Pull test built its upstream repository on git's default branch, which differs
    between machines. On CI the teammate's commit landed on another branch and the pull found
    nothing. Test repositories now name their branch, and an architecture test
    (`gitInitPinsBranch`) requires it.
  - The pets test expected a 3D render on the Linux runner, which has no WebGL and draws pets flat
    by design. It now expects 3D where WebGL exists and the flat drawing elsewhere.

## [1.35.1] - 2026-10-10

### Fixed

- **The 1.35.0 release could not be built.** A contributor doc named a generated folder
  (`ui-review/shots`) that exists only after a local run, so the release's lint failed on CI. The doc
  check now counts only files in the repository, so a local run catches this too. Everything listed
  under 1.35.0 ships in this version.

## [1.35.0] - 2026-10-10 (not released: the release build stopped at lint; shipped as 1.35.1)

### Added

- **"/" opens an actions menu you can filter.**
  - Clicking the "/" button and typing "/" in the message box open the same menu, with a "Filter
    actions…" box at the top, like VS Code's. "Chat settings" come first, then Claude's commands.
  - Rows are one calm line each: the names in one column and the descriptions in the next. The
    selected row's full description and arguments show in a footer.
  - The menu fits inside its pane and is opaque in every theme, Glass included.
- **Per-chat settings.** The first is "Show tool calls": hide or show what Claude ran and what came
  back, for this chat only.
  - You can change it mid-turn while Claude works.
  - The choice is saved per session, survives a restart, and applies in every window showing that
    chat.
  - A chat with no choice of its own follows Settings → General. The old per-window "Hide tool
    calls" checkbox is gone.
- **Spelling suggestions.**
  - Click a misspelled word in a text field to see suggestions; choose one to replace the word.
  - Right-click shows the app's own menu: Cut, Copy, Paste and Select all for text, plus a
    "Spelling" submenu over a misspelled word.
  - Settings → General gains a "Proofing language" setting, which follows your system language by
    default.
- **Find in a transcript.** Cmd+F on macOS (Ctrl+F elsewhere) opens a small find box at the top
  right of the transcript, like VS Code's, styled to match the theme.
  - Matches are highlighted, and the current one stands out.
  - The count shows "3 of 12", or "No results" in red.
  - Enter and Shift+Enter jump between matches.
  - Terminals keep their own keys.
- **Open a mentioned file in VS Code.** A file name or path in the transcript becomes a link when VS
  Code is available. The main process resolves it inside the session's own folder and opens only a
  file that is really there.
- **"Send now" on a queued message** sends it at once, interrupting the current turn instead of
  waiting for it to end.
- **Pull from a worktree's menu.** Right-click a worktree in the sidebar to fast-forward its branch
  from upstream. The item is disabled, with the reason, when the branch has no upstream.
- **The status bar shows what is running.** "Pulling feature/wt…" with a spinner, then "Pulled
  feature/wt (3 commits)" or "Pull failed" (click it for the error).
  - It covers Pull from the worktree menu and the shell toolbar's pull and push.
  - Several at once show as "+2", and hovering lists them.
  - Any future long action can use it.
- **Every message shows when it was sent** ("10:29 AM", "Oct 9, 10:29 AM"), above the message, as in
  VS Code's Claude chat. It shows once per minute, in the transcript and in the chat.

### Fixed

- **The "working" line no longer runs forever after Claude stops.** A turn now ends when Claude
  answers, even if a queued message never echoed back exactly. Before, the line could show
  "Pondering… (12391s)" with nothing running.
- **The "working" line appears again after you send.** Clicking a link in the transcript (which opens
  outside the app) could disconnect the window from its chats' updates until the tab was reopened.
- **Long durations read as hours, minutes and seconds** ("2h 5m 3s", not "7503s").
- **The "Queued" label no longer overlaps the message text.**
- **The shell toolbar reads well at every width**, like VS Code's panel header: "⌄ Shell", the
  branch and its behind/ahead count, then the actions.
  - What does not fit moves whole into one "»" menu, in priority order: a real popup anchored to
    the button.
  - The branch name shortens with an ellipsis, and the word "Shell" hides whole rather than being cut.
- **Narrow panes keep everything whole.**
  - The pane header shortens "Resume in terminal" to "Resume".
  - The message box's hint shows only when it fits, and Send stays on the right of its row.
  - The model and mode buttons compact before anything is cut.
- **The ACTIVE section lists a session once** when it is open in two panes.
- **The ACTIVE section shows a session as running while its background task runs**, in both chat and
  terminal sessions.
- **Pets wrap up their conversations.** When two pets meet, they take turns, at most five lines each,
  and end with a goodbye instead of stopping mid-topic.

### Changed (for contributors and agents)

- **A UI quality gate.** Every change a person sees has its states in a UI scenario
  (`tests/component/ui/`).
  - Each scenario runs a layout audit in two window widths and three themes. The audit fails on:
    clipped labels, cut-off controls, overlaps, popups the page shows through, browser-default
    controls, bullets in menus, misaligned toolbars, low contrast and unnamed icon buttons.
  - It saves screenshots for review; `npm run ui:review` puts them on one page.
  - `classesDefined` fails a class no stylesheet defines.
  - The Stop hook requires a scenario and a passing audit for any renderer change.
  - The `ui-review` skill holds the design-spec format and the review checklist.
  - `Menu` always draws the popup surface, so a menu cannot render unstyled.

- **New guards, each added after a Haiku agent's real shortcut:**
  - **Stop hook (the agent's turn end):**
    - checks the whole branch since `main`, not only uncommitted changes, including knip and the
      layer rules;
    - runs the tests the branch changed;
    - refuses a `src/` change with no test, and a branch with fewer test cases (unless a commit's
      `No-Test-Reason:` or `Removed-Tests-Reason:` trailer says why);
    - refuses to finish with uncommitted work;
    - stays blocked for five attempts, then records `apiary-not-done`.
  - **Lint rules:** `one-home-for-durations`, and `as never` casts are now rejected.
  - **Architecture tests:** `lintDisables` (a new disable is reviewed) and `preloadIsGenerated`.
  - **Comments:** placeholder comments ("will be shown here", "stub for") are errors.
- **Contract kind `local`** for calls implemented inside the preload (Electron's `webFrame`), still
  generated from the contract.
- **Running headless agents:** the `agent-orchestration` skill and `scripts/agents/run-agent.sh`
  (Haiku or Sonnet in worktrees, briefs, context limits, verifying claims, a watchdog for report
  polishing). The ledger is `docs/reviews/2026-10-09-progress.md`.

## [1.34.0] - 2026-10-08

### Added

- **Hide tool calls in the Chat tab.** A "Hide tool calls" switch beside "Show subagent messages"
  leaves out the boxes showing what Claude ran and what came back (Bash commands and their output,
  file reads, edits), so the tab is what you said and what Claude said and you do not scroll past
  them. It works in the chat view and in the plain transcript. The switch is for the window you are
  looking at and is not saved; it holds as you change tabs, and a permission prompt still appears
  when Claude needs an answer.
- **Settings → General → "Hide tool calls in the chat"** sets where the switch starts. Off by
  default, so tool calls are shown as before. Saving a different value takes effect at once, over
  any use of the switch.

### Changed (for contributors and agents)

These came from running the `correct` skill on how an agent built the feature above.

- **`createLocalStore`** (`src/renderer/state/`) is the store for in-memory, per-window state. The
  feature's first version hand-wrote a listener set, and renamed its `subscribe` to get past the
  duplicate-helper test. The new `apiary/stores-via-factory` rule keeps `useSyncExternalStore`
  inside the store factories, and `state/CLAUDE.md` has a "Which store" table.
- **The renderer's settings mirror is derived from the schema.** A new setting no longer needs
  edits in `state/settingsStore.ts`.
- **`npm run lint` runs the architecture tests** (`lint:guards`), and so does the Stop hook. The
  duplicate the agent hit was caught only by `npm test`.
- **A test checks that the version matches everywhere it is written:** `package.json`,
  `package-lock.json` and the newest changelog heading.

## [1.33.0] - 2026-10-08 (not released; shipped in 1.34.0)

One sanctioned way to do each thing, checked by a machine rather than written down. This release
follows `docs/reviews/2026-10-07-guardrails-review.md`, which checked the 2026-09-26 review against
1.32.3. It found that rules a compiler, linter or test enforced held through five feature releases,
and rules that lived only in prose did not. So 1.33.0 does three things. It turns each sanctioned way
into a check whose error names the fix, with shrink-only baselines for older code. It reshapes the
architecture so each check has one right answer. And it fixes the bugs the review found, each paired
with the guard that should have caught it.

### Security

- **Claude usage asks before reading your Claude Code sign-in.** The status-bar plugin now asks once
  before it reads Claude Code's token from the macOS Keychain or the credentials file. Nothing is
  read and no request is sent until you allow it. The token goes only to Anthropic's usage endpoint
  and is never logged or stored. Declining turns the plugin off, and switching it back on asks again.
  Installs that already used it are asked once too (ADR-0019).
- **Pasting into a terminal through Edit > Paste, Shift+Insert or middle-click strips escape
  sequences**, including the bracketed-paste end marker, like the other paste paths.
- **The IPC sender check rejects a message whose sender frame is gone**, instead of allowing it.
- **Viewing a pasted image no longer follows a symlink out of the images folder.**
- **Renderer test hooks are gone from the production renderer.** The one remaining test seam is
  inert in a packaged build.

### Fixed

- **A permission prompt no longer takes the keyboard while you type.** Enter sends your message
  instead of approving the tool. The prompt is announced and reachable with Tab, and "Yes" still
  takes focus when you are not typing.
- **The branch switcher and New worktree dialog no longer list a bogus "origin"** on git 2.48 and
  later. A local branch named like a remote one is no longer shown as `heads/...`.
- **Restarting a terminal could mark the new one as exited** and blank its screen when the old
  process finished dying a moment later.
- **A branch switched with `git checkout` outside Apiary shows in the sidebar** the next time that
  folder refreshes, without waiting for a full rescan.
- **A rendering error in one region no longer blanks the whole window.** This covers the title bar,
  update banner, status bar, pets, theme effects, and the Arrange, New worktree and Change branch
  dialogs. The failed region shows a short message with Try again, or nothing for the decorative
  layers.
- **A chat whose `claude` cannot start ends with an error**, instead of leaving the app unable to
  quit cleanly.
- **A stopped chat is announced as ended once.** Before, other windows could be told twice.
- **An ended chat is released once no window shows it**, instead of staying in memory until quit.
- **Pets and the update status could briefly show an older value** when a change arrived while the
  first read was still in flight.
- **Failures that used to do nothing now tell you.** This covers resizing or putting away a pet,
  refreshing the status bar, an application-menu item, a session-bar plugin action, opening or
  clearing the log folder, and rebuilding the search index. Every copy button now reports "Could not
  copy" the same way.
- **A terminal is no longer restarted when the check for its running processes itself fails.**
- **Screen readers no longer hear the elapsed seconds every second** while Claude works; they hear
  "Claude is working" once.
- **The running-tool dot in the chat pulses again**, instead of growing and fading.
- **A theme or pet prompt that starts with "-" is no longer read as a command-line option.**
- **The macOS signature check can recognise a signed build.** It had read the wrong output stream.
  There is no effect while releases are unsigned.

### Changed

- **Keyboard support.** The mode and model menus, the "/" command palette, the branch pickers and
  the terminal list answer to the arrow keys, Home and End, and give focus back when they close.
- **Pets can be focused with Tab.** Enter or Space opens the pet's chat, and Shift+F10 or the menu
  key opens its menu.
- **The message box's top edge and the terminal list's edge resize with the arrow keys.**
- **Less work in the background.**
  - Chat updates go only to the windows that show that chat.
  - Activating a tab in one pane no longer re-renders the others.
  - Pets follow app updates instead of polling every 10 s.
  - Running Claude processes are scanned at most every 3 seconds while sessions write.
  - Dragging the import dialog's edges saves once on release.
- **Saved files are safer.** Settings, window layout, themes and pets are written through one
  atomic, fsynced, versioned writer. A file from a newer Apiary is backed up to `<file>.v<N>.bak`
  before an older build rewrites it.
- **Bad input is rejected at the boundary.** Settings, pet and layout calls from a window are
  checked field by field in the main process; a wrong-typed value is ignored and logged.
- **Failures that used to vanish are written to the diagnostic log.** This covers background reads,
  failed settings and layout writes, chat start-up requests, and the search index.
- **Installers are smaller:** `three` is no longer packed into the app archive.

### Added (for contributors and agents)

- **Guard layer.**
  - `eslint/sanctioned.js` holds 30 `apiary/*` rules. Each has an allowlist of its sanctioned
    homes and a message naming the fix.
  - dependency-cruiser enforces layer direction, replacing madge.
  - Stylelint enforces token sizes, and a knip ratchet stops new dead code.
  - Thirteen architecture tests live in `tests/unit/architecture/`.
  - `check-doc-refs` now also checks symbols and links.
  - Every baseline may only shrink. `npm run lint:debt` shows what is left: 311, from 837.
- **Agent hooks** in `.claude/settings.json`: the edited file is linted after every edit, and a turn
  cannot end until typecheck and lint pass. `AGENTS.md` points other agents at `CLAUDE.md`.
- **One way to do each thing.**
  - **Main process:** one composition root, with chat and plugins as their own services. Every
    subprocess starts in `src/main/exec`, and every saved file goes through `src/main/fs`. One
    module reads git refs.
  - **Renderer:** a data layer (`state/` stores and commands with one error policy). Workspace
    selectors, and UI primitives for menus, listboxes, lists, resizing and dismissal.
  - **Shared:** settings declared once in a schema. Branded ids, strict IPC guards and typed events.
- **The contract suite covers every channel** (119 clauses). The component-test fake is rebuilt as a
  model of the main process: 75 of the clauses failed against the old fake.
- **Generators:** `npm run new -- ipc|store|feature|service <name>`.
- **Docs.**
  - `CLAUDE.md` is a rule-to-enforcer table.
  - New nested docs for chat, pets and the status bar.
  - ADRs 0011–0019.
  - `docs/reviews/2026-10-07-guardrails-review.md` and its progress ledger.
- **CI:** coverage is published on every run, and the full e2e suite runs nightly on Linux and
  macOS.

## [1.32.3] - 2026-10-07

### Fixed

- **What Switch both will do is shown in full.** The line beside it clipped a long branch name;
  it is now two lines, one per worktree, wrapping instead of cutting off the end.

## [1.32.2] - 2026-10-07 (not released)

### Changed

- **Search the branches the other worktree can move to.** The conflict dialog's dropdown is now a
  search box over a list, as in the branch picker: type to filter, arrow keys to move, Enter or
  Switch both to act, double-click to act at once. This folder's own branch stays first, marked as
  a swap, and the dialog no longer jumps as the list shortens.

### Fixed

- **A dialog that opens as another closes keeps the focus.** The closing one gave focus back to
  what opened it a frame later, taking it from the new one: the conflict dialog's search box lost
  its focus to the sidebar row.

## [1.32.1] - 2026-10-07 (not released)

### Fixed

- **The tool-block chevron test, properly this time.** It still failed now and then: it measured
  the chevron while it was turning, when its box is wider (a 16px square at 45° is 22.6px across,
  exactly the 3.3px it was off by). It now waits for the turn to finish. 1.31.15 had guessed at
  the pane settling instead.

## [1.32.0] - 2026-10-07 (not released)

### Added

- **Change a folder's branch from the sidebar.** Right-click a git folder or worktree and choose
  Change branch… to switch it without opening a session there.
- **Take a branch another worktree has.** When the branch you pick is checked out in another
  worktree, the dialog now offers to switch that worktree to a branch you choose (or swap with
  this one) and check the branch out here, in one step. It works from a pane's branch switcher
  too.

## [1.31.16] - 2026-10-07 (not released)

### Changed

- **Chat and Terminal.** A session's two views are now called Chat (was Transcript) and Terminal
  (was Session), and Resume reads Resume in terminal. The chat setting is now "Run sessions as a
  chat, like the VS Code extension".

## [1.31.15] - 2026-10-07 (not released)

### Fixed

- **A flaky tool-block test.** It measured the expand chevron against the window, so a pane still
  settling on a busy machine moved it; it now measures it against the row's right edge.

## [1.31.14] - 2026-10-07 (not released)

### Changed

- **A chat starts in Auto.** It started in Manual, asking before every tool call, unless a mode
  was picked before sending. If Claude Code's settings choose a mode (`permissions.defaultMode`, in
  your settings or the project's), the chat starts in that one instead.

## [1.31.13] - 2026-10-07 (not released)

### Fixed

- **A sent message no longer shows twice for a moment.** Claude writes a message to the session
  file before it confirms taking it in, so the file's copy appeared while the message still showed
  as queued.

## [1.31.12] - 2026-10-06 (not released)

### Fixed

- **A flaky layout test.** On a slow CI runner it sometimes clicked a layout picker opened for a
  different session; it now waits for the picker that names the session being placed. It had
  stopped the 1.31.11 release once.

## [1.31.11] - 2026-10-06

### Security

- **Dependency audit.** source-map-js 1.2.2, and katex 0.18 and smol-toml 1.9 under the Markdown
  linter (which pins the vulnerable ones). sprintf-js has no fixed release; it is only used for
  logging inside electron-builder's download helper at build time, so the audit gate allows it
  until 2026-12-31. 1.31.10 was tagged but not released: the gate stopped it on these.

## [1.31.10] - 2026-10-06

### Changed

- **Background tasks show a pulsing dot** under the chat, in place of a spinning glyph that
  wobbled.

## [1.31.9] - 2026-10-06

### Changed

- **Easier reading on glass.** A chat and a terminal now sit on the same soft dark surface: full
  strength under the text, thinning towards the sides so the glass still shows, with no hard edge
  where a terminal starts.

## [1.31.8] - 2026-10-06

### Fixed

- **A terminal that stopped drawing recovers by itself.** It took what you typed but never showed
  it, stuck at an old width, until the tab was closed and reopened. It now shows live output if
  catching up on the session never finishes, and rebuilds itself if it stops drawing. Both are
  noted in the diagnostic log.

## [1.31.7] - 2026-10-06

### Fixed

- **A session's hover card no longer pops up with the mouse elsewhere.** Something scrolling in
  another part of the window, such as a chat following Claude's reply, used to open the card of
  the row the pointer had last crossed, even after it had left the window. It also closed a card
  you were reading.

## [1.31.6] - 2026-10-06

### Fixed

- **A background agent's work no longer appears in the chat as Claude's own words.** Its tool
  calls and its report showed up in the conversation, then vanished, and were not in the session
  when continued in the terminal. They belong to the agent, not to the session.

## [1.31.5] - 2026-10-05

### Changed

- **Dependabot sends one batch a week.** All npm minor and patch updates come as one PR, all
  GitHub action updates as another, and each npm major on its own. A release must be a week old
  before it is offered.
- **Dependabot PRs can be merged as they stand.** A workflow (`dependabot-bump.yml`) adds the
  version bump and CHANGELOG section to each one, titles it with the version, and starts CI on it.
  When main moves, it redoes the bump on every open Dependabot PR.

## [1.31.4] - 2026-10-05

### Changed

- **Dependencies.** ESLint 10.12.0.

## [1.31.3] - 2026-10-05

### Changed

- **Dependencies.** @types/better-sqlite3 9.6.0 (matching better-sqlite3 13) and globals 17.13.0.

## [1.31.2] - 2026-10-05

### Changed

- **Dependencies.** js-yaml 5.4.2 (the build scripts use its named exports; the packaging config
  reads the same), typescript-eslint 8.71.0 and @eslint-react/eslint-plugin 5.23.3.
- **TypeScript stays on 6** until typescript-eslint supports TypeScript 7; Dependabot no longer
  offers the major update.

## [1.31.1] - 2026-10-05

### Changed

- **Developing Apiary needs Node 22.22.1 or newer** (was any Node 22), for lint-staged 17.
- **Dependencies.** Electron 44.5.1, Vitest 5.0.3, esbuild 0.28.2 and lint-staged 17.6.0. The CI
  and release workflows use the current GitHub actions: checkout 7, setup-node 7, cache 6,
  upload-artifact 7, download-artifact 8 and action-gh-release 3.
- **Vite stays on 7** until electron-vite supports Vite 8; Dependabot no longer offers the major
  update.

## [1.31.0] - 2026-10-05

### Added

- **Pets.** Small, bright, fuzzy 3D characters that live along the edge of the window: on the
  status bar, and up the sidebar's rail when it is collapsed.
  - **How they look.** Plush felt with real depth, rim-lit fibres and glossy eyes that catch the
    light. Each one is rendered once, in the background, and kept for next time.
  - **What they do.** They wander and run, sit and read, nap with a little Zzz, and visit each
    other to say hello. They watch while Claude works, celebrate when it finishes, and nudge you
    when a session is waiting on you.
  - **What they say.** Now and then a pet says something in its own voice, or thinks it in a
    cloud.
  - **Getting around.** Drag a pet anywhere along the bar or the rail. Right-click it to resize it
    (Small to Extra large, up to 128 pixels tall), put it to sleep, or put it away. Click it to chat.
  - **Turning them on.** Go to Settings → Pets. The first pet is hatched for you, designed by
    Claude. You can describe more ("a sleepy green frog in a tiny crown") or ask for a surprise.
    Up to three can be out at once.
  - **Models.** Each pet has a model of its own, Haiku by default. It is used about once an hour
    to write the pet's lines, and whenever you chat with it.
  - **Sharing.** Pets export to a `.apiarypet.json` file that someone else can import.
  - **Your attention, when it's due.** When a session finishes, a pet runs over under its pane
    and points at it, waving.
  - **Interest in the work.** While Claude works, a curious pet wanders over, looks, and says
    what it makes of what Claude is doing. Its model is told only the action ("Edit:
    csvWriter.ts"), never commands, output or anything said.
  - **Hobbies.** A pet can type on a laptop, lift dumbbells, eat a donut, sip juice, skip rope,
    paint a picture at an easel or skateboard along the bar, with real 3D props.
  - **Side-on when it suits.** Pets turn side-on to walk, run, drive, skate, type, eat, drink, fish
    and paint, and face you for everything else.
  - **Together.** A few times an hour they put on something special for a minute: a game of
    catch, tennis, sharing a snack, a picnic, fishing at a pond, reading under a tree (a friend
    may join), a drive in a little car, or a parachute jump off the rail. Other pets keep out of
    their way.
- **A pet is data, not code.** It chooses from Apiary's own parts and colours, so an imported pet
  can never put anything else in the window.
- **Pets cost the window almost nothing.** They are rendered in 3D only once, in a background
  worker, and kept for the next launch. They decide what to do in another worker, and every
  movement runs on the GPU compositor. Three pets touch the page about 30 times in five
  seconds. With pets off, or none out, nothing runs at all.
- **Project skills for agents working on Apiary** (`.claude/skills/`). `verify-apiary` drives the
  real built app in an isolated, off-screen instance and saves screenshots and measured state as
  proof, with a feature map of how to drive each feature. `blast-radius` checks what a change
  could break outside its diff. `correct` turns a repeated mistake into a check that fails.

### Fixed

- **The message box's grip dots** now sit in the gap between the panel's top line and the box,
  not on top of the line.
- **Pet speech bubbles and thought clouds are solid**, like menus, so they stay readable on glass
  themes.

### Security

- **Dependency audit.** `http-cache-semantics` updated past GHSA-ch52-4w7c-c8xp. The audit gate
  (`npm run audit`) can now allow an advisory that has no fixed version and cannot reach us, with
  a reason and a review-by date. The only one is `braces` (GHSA-vfj7-8cjw-p6xm), used by the
  Markdown and CSS linters on our own globs, until 2026-12-31.

## [1.30.0] - 2026-10-02

### Added

- **Chat in the transcript: what Claude Code's terminal shows under its last reply**, on a line
  above the message box: background tasks still running ("1 background task running · Run the
  e2e suite"), how long the last turn took and when it finished ("✻ Brewed for 33s · done 9:23
  am"), and the recap Claude Code writes when you come back to a session. Background tasks show
  for a session running in its terminal too, read from the session's file.
- **Copy by selecting**, in the transcript, as in the terminal: let go of the mouse over a
  selection and it is copied, with a short "Copied N chars" note. Right-click offers Copy as well.
- **The message box grows with what you type**, up to 40% of the window, so a long message can
  be read whole before you send it. Drag its top edge — marked with the same grip dots as every
  other edge you can drag — to make it taller; double-click the edge to go back to fitting the
  text.
- **A worktree made with "New worktree…" is in the sidebar straight away**, under the folder it
  was made from, with its branch — before anything has been sent in it, and after a restart. It
  used to appear only once its first message was sent, since until then no transcript names it.
- **Jump to latest**: scrolled up while Claude works, a button takes you back down to what is
  arriving.

### Changed

- **Moving between the chat and the terminal never stops Claude part-way.** "Continue in
  terminal" waits until the chat has finished its turn and its background tasks have ended
  (they run inside the chat's claude and would end with it); the bar says what it is waiting for,
  with Switch now and Cancel. And a message sent from the transcript while the session's terminal
  is working, or has background shells running, is typed into that terminal instead of stopping
  it — the transcript shows it arrive. Only an idle terminal is handed over to the chat.
- Tool calls show the first three lines of their input and of their output; "Show all N lines",
  or a click on the box, opens the rest. Both boxes are drawn on the terminal's dark background,
  as the extension draws them on the editor's, and wrap long lines instead of scrolling sideways.
- Your latest message is pinned at the top only once it has scrolled out of view — it no longer
  shows twice while the message itself is on screen. It is drawn solid, so the conversation no
  longer shows through it on glass themes, and going back to the message (click the pin) lands
  it below the pin rather than under it.
- Claude's replies in the chat are laid out as densely as in the extension. Lists took about
  twice their height: each item, and each nested list, was followed by a blank line (the
  whitespace between list elements was being drawn as line breaks). Spacing between paragraphs,
  list items and headings is tighter too.
- The "/" commands button is the same size as the context ring beside it.
- A message sent while Claude works shows as **Queued** at the bottom until Claude takes it in,
  then moves into the conversation where Claude read it.
- A background task finishing (`<task-notification>`) shows as a quiet line saying what finished,
  not as a message from you in raw tags, and is never the message pinned at the top. A slash
  command reads as you typed it (`/model opus`), and its output as a quiet line.

### Fixed

- **Scrolling up while Claude works stays where you scrolled.** The transcript followed new
  content whenever you were within 64px of the bottom; a trackpad scrolls a few pixels at a time,
  so the first steps up still counted as "at the bottom" and the next streamed word pulled the
  view down again. Any move up now stops following; reaching the bottom again resumes it.
- **A message sent while Claude was working stayed at the bottom of the chat for good**, under
  newer messages, and the chat could stay "working" after Claude had finished. Claude takes such a
  message into the turn in progress and answers both in one turn; the session file records it in
  a different form (a queued command) from the one the chat had shown. The transcript now reads
  that form, and puts the message where Claude read it.
- A turn Claude starts on its own — after a background task finishes — shows Claude working, with
  Stop, instead of the chat looking idle while replies arrive.
- The context ring shows from the start of a chat, including the first, long turn; it used to
  wait for a turn to finish to learn the context window's size (it now asks Claude, as the
  extension does).
- The model button says "Opus 5.5", not "Opus", with Claude Code versions that name the model by
  family alone in their model list.
- "Default model" no longer spills out of the model button when the row is narrow.
- Tool boxes are solid, and no longer use a fade mask: faint text from elsewhere in the
  conversation that appeared and vanished inside them was most likely that mask and the
  see-through boxes being repainted while scrolling.
- **No more white-and-orange focus borders, anywhere.** They were Chromium's own focus ring, drawn
  in the OS accent colour on any element the app had not styled itself — sidebar folders and
  sessions, the "+" and row buttons, tabs, the chat's controls, menus: 23 kinds of element. It
  appeared wherever focus landed after a key press, such as Escape or Enter closing a dialog and
  handing focus back to what opened it. It had been patched away one element at a time; it is now
  off for every element, and keyboard focus shows the app's own single accent line instead. A test
  checks every focusable element on screen, so a new one cannot bring it back.

## [1.29.1] - 2026-10-01

### Fixed

- CI's end-to-end smoke run no longer fails at random with `spawn ETXTBSY`. Electron 44 unpacks
  its binary the first time it is asked for, and two test workers asked at once; Playwright now
  asks once before the workers start. No change to the app itself.

## [1.29.0] - 2026-10-01

### Added

- **Chat in the transcript**, like the VS Code extension (Settings → General, off by default).
  A message sent from a session's transcript runs it as a chat instead of typing into its
  terminal, and the view stays on the transcript:
  - replies stream in as they are written, under a working line with Claude's changing words,
    how long it has been working, and Esc (or Stop) to interrupt;
  - each tool call is one row with its input and output together (the command and what it
    printed, the file, the pattern), and a dot that turns green or red when it finishes;
  - thinking shows as "Thought for 4s · 512 tokens" (or "Thought" for older turns);
  - permission prompts are answered right there — Yes, Yes and don't ask again, or No with a note
    for Claude;
  - your latest message stays pinned at the top while you scroll;
  - the message box shows the model Claude is really running and its effort ("Opus 5.5 Medium") —
    click it for Claude's own model list and an effort scale — a ring with how much of the context
    is used, and the permission mode (Manual, Edit automatically, Plan, Auto) as a button that
    opens a menu saying what each one does; you can queue a message while Claude works;
  - a "/" button searches Claude's slash commands — built-in ones like `/compact` and `/context`,
    and your skills and plugin commands — and runs the one you pick (one that takes arguments goes
    into the message box to finish). After `/clear`, the tab follows Claude to the new session it
    starts.

  It is the same conversation either way: the transcript is still read from the session's own
  file, and a session runs as a chat or in its terminal, never both: sending from a transcript whose
  terminal is running moves it to the chat, and "Continue in terminal" moves it back to Claude
  Code's own terminal.

### Fixed

- Quitting from Ubuntu's dock (or closing each window in turn) brings every window back next
  time, not only the last one closed. Windows closing one after another were each taken as "closed
  by the user"; a window now keeps its saved layout for a few seconds after closing, and only loses
  it if the app carries on running.

## [1.28.0] - 2026-10-01

The rest of the 2026-09-26 codebase review's follow-up list (all but update-feed signing).

### Changed

- A terminal's output now goes only to the windows showing it, instead of to every window.
- React 19, xterm 6, marked 18, chokidar 5 and TypeScript 6. TypeScript 7 waits on
  typescript-eslint, which does not support it yet.
- Dialog, resume-bar, crash-screen and notification buttons all use the one shared button style;
  notification and settings preset buttons now look pressed when clicked like every other button.
- Internals, no change in behaviour: the window's session bookkeeping is one reducer behind a
  provider, with its effects in named hooks and every dialog in a `DialogHost`; the sidebar and the
  session pane are split into sections and hooks (`App.tsx` 1,817 → 807 lines, `Sidebar.tsx`
  1,259 → 463, `SessionColumn.tsx` 818 → 263); the main process's session catalogue and session
  actions are their own modules, built by one `createContainer`; session and terminal ids are
  distinct types, and the git and plugin calls take one terminal reference instead of a key and a
  flag; session-bar plugins ask Apiary for the folder's remote instead of running git themselves.

### Fixed

- "Remove note" is drawn in the danger colour it was always meant to have.
- The Claude usage status item never reads the macOS Keychain for a `CLAUDE_CONFIG_DIR` install,
  whose credentials Claude Code keeps under a different entry.

### Tests

- One behavioural contract runs against both the component tests' fake API and the real main
  process, so the two cannot drift apart unnoticed; the shared git-repo and session fixtures live
  in `tests/fixtures/`.
- `npm run test:packaged`: an opt-in smoke test of the packaged app (on macOS only after
  `codesign --verify` passes).

## [1.27.0] - 2026-09-30

### Added

- Ctrl+Z in a Claude Code terminal now asks before suspending Claude ("Don't suspend" is the
  default, so an Enter out of habit keeps it running), and says that Claude's own undo is Ctrl+_.
  Shell terminals are unchanged: Ctrl+Z goes straight to the shell.
- A suspended Claude Code gets a Resume bar (or press Enter) that brings it back with the draft in
  its prompt intact. Typing `fg`, as Claude suggests, could not work: it runs with no shell in front
  of it. Keys typed while it is suspended are no longer passed on, so they cannot end up in the
  prompt, and Ctrl+C cannot kill it by accident.
- "+" on a git folder (a repository or one of its worktrees) now offers two things: a new Claude
  session there, as before, or **New worktree…**. That asks for a folder name (created as
  `<repo>.worktrees/<name>`, the same layout as the simple-worktrees VS Code extension), then the
  branch to check out: an existing local branch (one already checked out elsewhere is shown but not
  offered), a remote branch (tracked by a new local branch, or reusing the local one of that name),
  or a new branch from a base of your choice. Claude then starts in the new worktree. "+" on a
  folder that is not a git repository still starts a session straight away.
- A group you made in the sidebar has a "+" of its own: it opens a folder picker, starts a Claude
  session in the folder you choose — any folder, including one Apiary has never seen — and files
  that folder under the group. Before, a session could only be started in a folder that already
  had one, or in a worktree.
- A status bar along the bottom of the window, and the first thing on it: **Claude usage**,
  the claude-usage-stats VS Code extension brought into Apiary. It shows the 5-hour and 7-day limits
  (`5h 10% (2:20 pm) · 7d 2%`), turns amber and then red at the warning and danger levels, marks a
  value as stale when a refresh fails, and has a refresh button. Hover for today's, this week's and
  this month's tokens and estimated cost beside the limits; click for a dashboard with limit gauges,
  the last 7 days as a stacked chart, a per-model table and the monthly trend. Its refresh interval
  and warning levels are in Settings → Plugins. The bar takes plugins, so more can be added the way
  session-bar plugins are.
- The title bar and menu bar follow the theme, as VS Code's do. On Linux and Windows, Apiary draws
  its own title bar with File / Edit / View / Window / Help in the theme's colours, and the system
  still draws minimise, maximise and close over it in matching colours; the title names the session
  in front. On macOS the menus stay in the system menu bar and the strip beside the traffic lights
  follows the theme. The menus are the same menus, with the same shortcuts. Settings → General →
  "Use the system title bar" goes back to the operating system's own, for a window manager that does
  not get on with a custom one.

### Fixed

- Switching branch no longer fails with "fatal: only one reference expected, 2 given" on git older
  than 2.44 (Ubuntu 24.04 ships 2.43). 1.26.0 passed `--end-of-options` to `git checkout`, which
  those versions count as a second ref, so every switch failed before git could say the branch was
  checked out in another worktree. Refs that look like options are now refused by Apiary itself,
  and a branch held by another worktree gets its proper message again.

## [1.26.1] - 2026-09-28

### Fixed

- The release workflow now installs Chromium before running the component tests. 1.26.0 was tagged
  but never published: its verify stage failed on the missing browser, and the all-or-nothing release
  built nothing. 1.26.1 is 1.26.0 plus this fix.

## [1.26.0] - 2026-09-28

Everything below comes out of the 2026-09-26 codebase review (115 findings; see
`docs/reviews/2026-09-26-codebase-review.md` §7 for the finding-by-finding reply).

### Security

- **Upgraded Electron from 38 to 44** (three majors past end of support), along with every other
  dependency `npm audit` (run with dev dependencies included, not `--omit=dev`) flagged:
  electron-builder, `@electron/rebuild`, `better-sqlite3`, `node-pty`, Vitest and its browser-mode
  packages, Vite, electron-vite and Playwright. `npm audit` now reports 0 vulnerabilities, down from
  28, and is a required gate in both CI and the release workflow, ahead of build and test.
- Replaced the npm `shellcheck` package (an unfixed zip-slip vulnerability in its `decompress`
  dependency) with a script that runs a system-installed `shellcheck`.
- A transcript can no longer inject forms, `<style>` or a same-window navigation: markdown is
  sanitised to a strict allowlist, and a same-app navigation must match the current page exactly.
- Pasted text can no longer end early and run as keystrokes, in both the composer and terminals.
- `APIARY_*` test-only environment hooks and `ELECTRON_RENDERER_URL` are now ignored in a packaged
  build.
- A verified update download is quarantined on macOS (so Gatekeeper still evaluates it), confined to
  a private temporary directory until verified, and re-hashed again immediately before it is opened.
- Electron fuses (disabling `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, `--inspect`; enabling asar-only
  loading, asar integrity validation and cookie encryption) are set on packaged builds; every GitHub
  Action used in CI and release is pinned to a commit SHA.
- The release workflow is restructured into verify → build → publish stages, so a failing platform
  can no longer ship a partial release, and the `contents: write` token is only ever handed to a
  publish step that runs no third-party code or install scripts.
- Several IPC handlers now reject or clamp out-of-range/spoofed input instead of trusting it (a
  transcript-paging cursor, a terminal resize, a window-layout report, an import path), and every
  `ptyWrite`/`ptyResize`/`ptyKill`/`reportTabs`/`logWrite`/`renameTerminalInClaude` message is now
  checked against the app's own renderer origin.
- Git ref names from remotes or typed input can no longer be parsed as command-line flags or fall
  back to a pathspec checkout that discards local edits.
- Only the clipboard permission is granted, and only to the app's own page; every other permission
  request (camera, microphone, screen capture, HID/serial/USB) is refused.
- The diagnostic log now redacts credentials embedded in URLs and AWS/Slack/npm tokens/PEM private
  keys, closing a gap where a log field could previously overwrite the redacted message.

### Added

- An `e2e-smoke` CI job runs the smoke test suite on Linux under xvfb; Dependabot now tracks npm and
  GitHub Actions updates; a failed end-to-end test now saves a trace, screenshot and retries once on
  CI.
- Test coverage reporting (`npm run test:coverage`, `test:component:coverage`), no thresholds yet.
- `CONTRIBUTING.md`, `LICENSE` and `.nvmrc`; CLAUDE.md is restructured into a short root file plus
  topic docs (`docs/architecture/`, `docs/{testing,debugging,environment,packaging}.md`, `docs/adr/`)
  so the "why" for a subsystem lives next to its code.
- A CI check (`scripts/check-doc-refs.mjs`, run as part of `npm run lint`) that fails the build if a
  path documented in CLAUDE.md or the architecture docs stops existing.

### Changed

- **Performance:** a file-watcher event now re-reads only the transcripts that changed, instead of
  the whole session library on every tick; git status/branch/worktree lookups use fewer subprocess
  spawns (e.g. status: up to 4 → 2 per check); re-indexing a growing transcript for search is now
  incremental (measured ~12x faster: 25ms full scan vs. 2ms for one appended message on a ~20MB
  transcript); terminal output is coalesced per tick before being sent to windows instead of one IPC
  message per chunk; and merge-request status lookups and pty data/exit subscriptions are shared
  across mounted components instead of opened once per instance.
- **Accessibility:** every dialog (delete/conflict/move/worktree-conflict confirmations, plus the
  note, import, settings and branch-switcher dialogs) now traps Tab, closes on Escape, is named for
  screen readers, and restores focus to whatever opened it. Context and git menus are fully
  keyboard-operable; a session's hover card is reachable by Tab and no longer claims a
  non-interactive tooltip role it can't live up to. The session tab strip is a proper WAI-ARIA
  tablist (arrow keys, Home/End, Delete-to-close) and the sidebar's folder/session list is a proper
  ARIA tree (one keyboard stop for the whole tree instead of one per row) with full arrow-key
  navigation, including moving a pinned session or folder up/down from its context menu. The sidebar
  resizer, bottom-pane resizer and pane dividers are keyboard-operable. Every looping animation now
  respects "reduce motion", and the "running" status dot gets a static ring so colour isn't the only
  thing distinguishing it from "idle".
- Git status for a folder that isn't a repository now resolves quietly instead of rejecting on every
  five-second poll.
- A theme's model, effect and font pickers can no longer drift from what the theme generator itself
  accepts.
- Packaged builds are smaller: renderer-only npm packages and native-module build-time artefacts are
  excluded (measured on macOS arm64: the `.app` is ~7% smaller, the app bundle's `asar` is 5.2M, down
  from 15M).
- Native module rebuild steps were dropped from every npm script — `better-sqlite3` and `node-pty`
  now ship prebuilt binaries that work under both Node and Electron with no rebuild step, closing the
  long-standing native-ABI trap.
- Changed: internal restructuring — the IPC contract (channel names, argument shapes, result types)
  now lives in one typed, declarative source (`src/shared/ipc/contract.ts`) instead of being
  hand-written three times; `AppService` and `src/main/ipc.ts` (a combined ~2,000 lines) are split
  into small, independently-tested modules under `src/main/{sessions,git,terminals,search,windows,
  ipc}/`; `src/main` and `src/renderer` were reorganised into feature folders; and the test suite was
  split into parallel `unit`/serial `integration` Vitest projects with a native-import purity check.
  None of this changes app behaviour.

### Fixed

- The composer no longer carries a draft, attachment or model choice from one session tab into
  another.
- Pressing Escape while naming a theme no longer closes the whole Settings dialog.
- The git toolbar and a session's plugin buttons (e.g. its merge-request status) no longer briefly
  show a tab you've switched away from if its own request was slower than the one for the tab now in
  front.
- Resting the pointer on a tab's arrange or split button to preview layouts no longer steals keyboard
  focus away from what you were typing in.
- A failed git operation's error banner now headlines the actual conflict/failure line instead of
  git's own progress chatter (e.g. "Auto-merging README.md").
- A theme change while Settings was open no longer applies twice.
- Settings no longer opens a second, duplicate subscription to the updater, so an update push while
  Settings was open is handled once, not twice.
- Clicking "Rebuild index" while a background indexing pass was already running could leave a
  silently incomplete index; it now always finishes with a fully rebuilt one.
- A rescan triggered from the menu or the periodic auto-import timer now updates every open window's
  sidebar, not only the front one.
- `settings.json` and the window-layout file are now written atomically, so a crash or power loss
  mid-write can no longer corrupt them and silently reset settings or layout to defaults.
- A launch failure (a locked/corrupt database, an unwritable data directory) now shows an error
  dialog and logs it, instead of silently opening no window at all.
- An unobserved promise rejection or uncaught exception in the main process is now logged instead of
  vanishing without a trace.
- Opening a session's folder in VS Code no longer crashes the app if the VS Code binary has been
  removed or made unexecutable.
- Quitting now reliably cancels an in-progress theme generation, stops the updater and the session
  tracker, and closes the background search worker — previously all four could keep running (in the
  theme generator's case, spending real tokens) after the app had exited.
- A session's terminal screen buffer is now released when its process exits on its own, not only
  when explicitly closed.
- Switching branches, pulling or fetching no longer waits for (or triggers) a full library rescan
  just to update the sidebar.
- Dragging the sidebar or bottom-pane resizer and relaunching immediately no longer reverts to the
  pre-drag size.
- A session that resolved after a manual sidebar refresh no longer gets stuck as a pending "New
  session" tab.
- A failed branch checkout, create or merge now shows a plain message instead of Electron's raw
  internal error text, and is reported once instead of twice.
- The branch switcher now re-lists branches when you switch tabs while it's open.
- A render error inside the sidebar or a dialog no longer blanks the whole window — just that part
  re-renders as a crash notice.
- Opening Settings or the Import dialog now reports a failed initial read instead of showing an
  empty list or "Loading…" forever.
- A rare case where checking out a branch by pressing Enter in the branch switcher's search field
  could reopen the dialog it had just closed.
- A sidebar row's accessible name no longer drifts on its own as a note's age ticks over.

### Removed

- An unused internal terminal-output replay buffer that cost a copy of up to 256KB on every pty
  output chunk in production, with no code path that ever read it back.

## [1.25.0] - 2026-09-26

### Added

- **Show all worktrees**, in a folder's right-click menu. The sidebar only knows about worktrees
  a Claude session has run in, so a worktree you haven't used yet was nowhere to be found. Tick
  it and every worktree of that folder's repository is listed, the unused ones greyed, each with
  its "+" to start a session there. Untick it to hide them again. The choice is remembered per
  folder and shared across windows. A folder with no other worktrees says so rather than
  appearing to do nothing.

### Fixed

- On glass themes, a right-click menu in the sidebar no longer slides under the pane beside it.
  Each glass panel is its own stacking layer, so a menu drawn inside the sidebar could never rise
  above the session pane next to it. Menus are now drawn above the whole window.
- A repository folder that is in the sidebar only because one of its worktrees has sessions can
  now start a new session with its "+" and pull from its hover card. Both used to fail with
  "Unknown project", because nobody had run Claude in the repository folder itself.

## [1.24.3] - 2026-09-26

The same app as 1.24.2, released for macOS too. 1.24.2's macOS build stopped at its lint step,
whose shellcheck download was rate-limited by GitHub; the build now authenticates that download.
A component test that could race the app's fonts loading on a cold build machine waits for them.

## [1.24.2] - 2026-09-26 (Linux only)

1.24.1 was tagged but never released: one of its new tests measured timing that did not hold on
the build machines, which are faster than the machine it was written on. 1.24.2 is 1.24.1 with
that test rewritten to prove the same thing without timing. Everything below under 1.24.1 ships
in this release.

## [1.24.1] - 2026-09-26 (not released)

### Changed

- The code is now linted — ESLint, Stylelint, markdownlint and shellcheck — with commit hooks
  and a CI check. Nothing about the app changes, apart from the fixes below.
- The end-to-end tests no longer leave copies of the app running (a run could pile up two dozen
  in the Dock), and test runs show no Dock icon at all.
- The test suite is faster: most interface tests now run as component tests in a browser (~20 s),
  the remaining end-to-end tests run in parallel (~3 min, from ~14), and CI runs the unit,
  integration and component tests on every push.

### Fixed

- A message that fails to reach a running session is now written to the diagnostic log instead
  of disappearing without a trace.
- A window's layout is saved half a second after its tabs change, as intended, even while the
  window is busy re-rendering (the save used to keep being postponed).
- **Quitting during a big rescan no longer leaves Apiary running in the background.** With a few
  hundred folders a rescan takes half a minute, and quitting waited for all of it — windows gone,
  the app still running. It now stops the rescan and quits at once.

## [1.24.0] - 2026-09-25

### Added

- **A minimal shell prompt, on by default.** Terminals Apiary opens show nothing but `$` — no
  user, host or path — so the whole line is yours. Works in bash (macOS's own and newer) and zsh,
  on macOS and Linux, applied after your own startup files so everything else they set up stays.
  Settings → Terminal turns it off.
- **Pull any branch from the branch list.** A pull button sits beside each local branch's copy
  button. It fast-forwards that branch from its upstream — the current branch, one checked out in
  another worktree, or one not checked out at all, without switching to it — and says how many
  commits arrived. A branch with local commits the remote does not have is left alone, with a
  message saying why.
- **The terminal list fits its names and can be resized.** It is as wide as the longest terminal
  name instead of a fixed 180px, and dragging its edge makes it any width you like (remembered;
  double-click the edge to fit the names again). Names are never cut short to hold room for the
  rename and close buttons: those appear over the end of a row on hover, with the name fading out
  under them, and the list does not jump.
- **Swap panes by dragging.** Drag the empty part of a pane's tab bar onto another pane and the
  two trade places, each whole — tabs, the session in front and its running terminals — with the
  layout and its sizes unchanged.

### Changed

- **Tabs have a new look**: quiet chips, with the active one lifted — no accent-coloured bar
  along its top, and no focus ring around it after a click.
- **The terminal in front is a lifted chip** in the terminal list, like the tab in front, instead
  of a shaded row with an accent bar down its edge.
- **The search row stays put** at the top of the sidebar while the session list scrolls under it.
- **Unnamed running sessions are explained.** Sessions you started in Apiary that Claude has not
  named yet (it names a session at its first message) and that are not open in any window are
  listed under their own heading, *Unnamed, running*, each with a stop button — instead of as
  unlabelled "New session · …" rows under Recent.
- The README screenshot shows the default Liquid Glass theme.

### Fixed

- **No more bar under a terminal's last line.** The strip a terminal leaves below its last row —
  which on glass themes showed as a lighter bar that changed height as the pane was resized — is
  now the terminal's own colour.
- **Terminals end their text at the same height in every pane**: rows sit at the bottom, so a
  Claude session and its neighbour line up instead of stopping up to a row apart.
- **Counts on group headings line up** with the Active, Pinned and Recent counts above them.

## [1.23.0] - 2026-09-25

### Changed

- **Liquid Glass is the default look** for a new install. If you have already picked a theme —
  or Apiary's original look — you keep it; Reset to original still takes you back.
- **Glass themes are as snappy as the original look.** Hovering, scrolling, folding, dragging a
  divider and typing in a terminal lagged behind the pointer by most of a second on Liquid Glass
  on some machines (Linux especially). The glass is now drawn in a way that costs almost nothing:
  the background behind the panes is blurred once where it is drawn, instead of every pane
  re-blurring it on every frame. Menus and dialogs on glass are a thicker tint instead of blurred.
- **Animated themes go easier on machines without GPU compositing**: effects move at a lower
  frame rate there, and pause while you drag a divider.
- **Corners match the theme everywhere.** Toolbar buttons (like Hide shell), rows, lists, menus
  and code blocks now take their roundness from the theme, so on a rounder theme a button sits
  inside a card's corner with the same curve instead of looking square. The original look is
  unchanged.

## [1.22.1] - 2026-09-25

1.22.0 was tagged but its build failed, so it was never published; everything below is new since 1.20.0.

### Added

- **Describe a theme, and Claude designs it.** In Settings → Themes, write what you would like —
  "a theme like the Matrix movie", "a cool cyberpunk theme", "a calm forest at dusk" — and your own
  `claude` designs it. The whole app switches to it as a preview straight away. Ask for changes
  ("more green", "less glow", "rounder corners"), step back and forward through the versions, then
  Keep it, Save it under your own name, or Discard it. Choose which Claude model designs themes
  (Sonnet by default). A design usually takes under a minute.
- **Claude cannot break the app.** It is run with no tools at all, none of your CLAUDE.md files,
  skills, hooks, plugins or MCP servers, in an empty folder, and without saving a session. It
  can only return a description of a theme, and everything in that is checked before anything is
  applied: colours must be real colours, numbers are kept in range, unknown fonts and effects are
  ignored, and text that would be hard to read is adjusted. Anything that was changed is listed
  under the preview.
- **A new look: floating panels.** The sidebar, each editor pane and its shell are rounded cards
  with a small gap between them, like VS Code. Every gap is a resize handle, marked with grip
  dots that brighten under the pointer; the pointer turns into a resize cursor a few pixels either
  side of the gap and stays one for the whole drag.
- **Themes.** Matrix, Neon cyberpunk, Paper and Liquid Glass ship alongside Apiary's original look. A theme
  changes colours (the terminal's included), fonts, corner roundness and spacing, and can add
  effects: falling code, a synthwave grid, starfields, an aurora, scanlines, a neon glow, a CRT
  vignette, paper grain and more. Save any theme under your own name, rename it, delete it. Every window
  switches together, and your theme is back when you relaunch.
- **Glass themes, down to macOS-style liquid glass.** Ask for "frosted glass" or "macOS liquid
  glass" and the panels become panes of glass: see-through and blurred over a colourful moving
  background, with a bright rim, a sheen and — for liquid glass — edges that bend what is behind
  them like a lens. Menus and dialogs become glass too, thick enough to read over text, and the
  terminal can be see-through as well. A Liquid Glass theme ships as an example. Readability is
  still guaranteed: wherever something bright behind the glass would make text hard to read, that
  pane is made thicker.
- **Effects are gentle by design.** At most 30 frames a second, paused when a window is hidden or
  left in the background, and still under your system's reduced-motion setting. Settings has an
  Animated effects switch and an intensity slider. On solid themes the transcript, terminals and
  dialogs always sit on a solid background, so text stays readable.
- **Always a way back.** Reset to original in Settings; View → Reset Theme
  (Cmd/Ctrl+Alt+Shift+T) in the application menu, which no theme can hide; and a `--safe-theme`
  launch option that opens with the original look for one run.

### Changed

- **Scrollbars stay out of the way until you use them**, as VS Code's do: they appear when the
  pointer is over a list or while it scrolls, and the thumb is rounded.

## [1.20.0] - 2026-09-24

### Added

- **Pull and push say how many commits moved.** "Pulled 3 commits from upstream.", "Pushed 2
  commits to upstream.", "Already up to date.", "Published the branch with 1 commit." — in the
  shell toolbar, the ... menu, and the pull offered for a branch in another worktree. It used to
  say only "Pulled" or "Pushed" whether anything happened or not.
- **Copy a branch name from the branch list.** Hover a branch, remote branch or tag in the branch
  switcher and click the copy button on its right; the switcher stays open and nothing is checked
  out.

### Fixed

- **A fork you have not typed in yet is named in Active, and renaming it works.** Claude writes no
  transcript for a fork (or a new session) until something happens in it, so Apiary had no session
  to attach the tab to: Active showed its raw `new:<uuid>` id, and renaming it or pressing Refresh
  changed nothing. Active now shows the tab's own name, and a rename is also typed into that Claude
  as `/rename`, which makes Claude write the transcript, so the tab becomes a real session with the
  new name. Verified against a real Claude fork.
- **The shell works after restarting Apiary.** Shells end when Apiary quits, but a session's shell
  tab was still listed afterwards, so showing the shell opened a dead terminal: a blinking cursor
  with no prompt, which hiding and showing again did not fix. A listed shell with nothing running
  behind it is now started again, under the same name, when it comes on screen.
- **A session moved to another window stays in Active throughout.** It used to drop out of the
  list and reappear a second or two later, once the receiving window had loaded.
- **A tab moved into a new window always starts with the sidebar folded.** Window numbers are
  reused, and a new window could pick up an earlier same-numbered window's "sidebar open" and arrive
  with the sidebar fully out.
- **Shells stay listed when a tab picks up its session.** Shells opened in a new session before it
  had a transcript dropped out of the terminal list once it did.

## [1.19.0] - 2026-09-24

### Fixed

- **A session's tab now follows the session its terminal is really on.** Typing `/resume` in a new
  session, or `/clear` in any session, moves Claude to another session in place, and Apiary had been
  guessing which session a terminal belonged to. A new session in which you typed `/resume` stayed a
  `new:<uuid>` tab for good: its id shown in Active, pinning it did nothing, it never reached Recent,
  and Fork and Move into New Window were greyed out. Apiary now reads Claude's own record of which
  session each running terminal is on, so all of those work, and a forked or new session is picked
  up as soon as it has a transcript. Verified against real Claude sessions: a new session, `/clear`,
  `/resume` inside a new session, and a fork from the tab menu.
- **Sessions no longer silently stop saving when Apiary is started from inside Claude Code.**
  Launched from a shell Claude Code had opened (an `npm start` in a Claude terminal, or a VS Code
  window with the Claude extension), Apiary passed that session's markers on to every session it
  started, and Claude then saved no transcript for any of them.
- **Renaming a session in Claude now shows in Apiary,** and **renaming it in Apiary now reaches
  Claude**, so the VS Code extension and `/resume` show the same name. Apiary types `/rename` into
  the running session only when Claude is idle and nothing is typed in its input box; otherwise it
  waits, and gives up rather than interrupt. A session nobody has typed in yet is called "New
  session" rather than showing its raw id.
- **Links in a transcript open in your browser.** Clicking one used to turn the Apiary window into
  that web page, with no way back.
- **Merge-request status stays current, and Refresh re-checks it.** A row asked for its MR status
  once, when it appeared, so a merged `!1328` could say "opened" in Active all day. Rows now re-ask
  every couple of minutes, and Refresh discards what is cached. Open MRs are re-checked sooner than
  merged or closed ones.
- **The layout picker no longer vanishes on the way to it.** Moving from a row's layout button to
  its picker crossed the row's other buttons, and the picker closed unless you moved fast.
- **Recent's dismiss button** is now the same size as the row's other buttons and sits among them,
  instead of a larger button on top of the layout button.
- **Dragging a tab from a torn-off window back onto the main window moves it back.** It could be
  refused (a still-unresolved tab) or, on Linux, swallowed by the main window's tab strip.
- **Searching straight after launch finds sessions by what was said in them.** A search typed
  before the search index had caught up got an empty answer and kept it until the query changed;
  it is now asked again as soon as the index updates.
- **Exiting a session no longer closes its tab.** Its tab stays, with its transcript, and Active
  shows it as stopped — a state that could previously never be seen.

### Added

- **Torn-off windows keep the sidebar,** folded to its rail by default so the session still gets
  the room.
- **Collapse-all on group headers,** like the one on folder rows: every folder in the group folds,
  and the group stays open.
- **Edit a session's note from its Active row.**
- **More in the diagnostic log**: which session each terminal moved to, tabs following them,
  whether a rename reached Claude, merge-request lookups, and links opened or blocked.

## [1.18.2] - 2026-09-22

### Added

- **Pull the latest of a branch from a folder's hover card.** A down-arrow beside the branch
  name fast-forwards that worktree from its upstream and says how many commits arrived, or that
  it was already up to date. It only ever fast-forwards: if the branch has diverged, or an
  uncommitted change would be overwritten, git's refusal is shown and nothing is changed — so a
  click on a folder you are not looking at can never leave it mid-merge. Offered on folder cards
  only, since a session card's branch may be the one it was recorded on rather than today's.

### Fixed

- **Clicking a session no longer scrambles the conversation in its terminal.** A terminal
  attaching to a running session was caught up by replaying the session's raw output, which had
  been drawn at other widths by a program that places every word at an exact column; in a
  narrower pane, words landed in the wrong places and lines overwrote each other. It is now given
  a rendered snapshot of the screen instead, painted at the size it was drawn at before the pane
  resizes it. Measured on recorded Claude sessions: 156 garbled lines before, none after.
- **Updating a .deb installation on Linux downloads the .deb.** It downloaded the AppImage — not
  what was installed, and on Ubuntu 22.04 and later unable to start at all
  (`dlopen(): error loading libfuse.so.2`). The banner now offers `sudo apt install` on the
  downloaded package, verified on a stock Ubuntu 24.04. An installation still on 1.18.1 or
  earlier will fetch the AppImage one last time: install 1.18.2's `.deb` from the release page by
  hand to get past it.

## [1.18.1] - 2026-09-21

### Changed

- **Hover cards open beside the sidebar instead of over it.** Below the row, a card covered the
  next several sessions, so you could neither read them nor move onto the next one without first
  backing out. It now sits out past the sidebar's edge, top-aligned with its row, and the list
  underneath stays whole. (An older version placed it beside the row and was moved for covering
  neighbouring rows; the rule now checked is simply that the card covers no session at all.)
- **Reading down the list is quicker.** Once one card is showing, the next row's opens after a
  brief pause rather than the full hover delay, so running the pointer down the sidebar reads
  each session in turn instead of flickering blank between them.
- **Only one hover card or layout picker is ever open at a time.** Opening one closes any other,
  so cards cannot stack up whatever their timers do.

### Fixed

- **Scrolling the sidebar no longer leaves a trail of hover cards.** Rows sliding under a still
  pointer each opened a card, and none of them could close: the same event that would have
  dismissed one was being discarded as "the row moved, not the pointer" — which is exactly what a
  scroll looks like. Cards are now put away as soon as the list moves and come back once it
  settles, on the row the pointer actually ended up over.
- **The layout picker opens beside its button instead of below it.** Directly underneath, the
  pointer had to cross the next session rows to reach the menu, and each row it crossed armed its
  own hover card and stole the gesture before the menu could be clicked.
- **The layout picker can no longer be stranded in the corner of the window.** A hidden or
  detached button reports an all-zero rectangle, which the placement maths clamped to the top-left
  margin, and the popup then sat there ignoring clicks. A popup with no real anchor is no longer
  opened at all.
- **The Active section shows merge-request status,** matching the tree and Pinned. A session
  titled `!1261` read `(merged)` two sections down while Active showed the bare title — the
  section meant to be read at a glance was the one out of date.
- **Collapsing a folder that holds the open session is no longer undone.** With "Reveal the open
  session in the sidebar" on, revealing re-ran on every collapse change, so clicking the chevron
  could be reverted by the render it caused. Revealing now responds to the selection changing, as
  intended, rather than standing as a rule that keeps those folders open.

## [1.18.0] - 2026-09-19

### Added

- **Windows come back the way you left them.** Every window's size, position, panes and tabs are
  restored on relaunch, and a session that was actually running when you quit resumes running
  rather than reopening as a plain transcript.
- **Search stays responsive with thousands of sessions.** Typing is never blocked by filtering:
  the box shows what you typed immediately and a small spinner while the results catch up, rather
  than appearing to swallow keystrokes and then producing them all at once.
- **An Active section above Pinned** lists every session open across all your windows — including
  ones torn off into a window of their own — with a status dot for running, waiting on you, idle
  or stopped. Each state has its own animation as well as its own colour: a slow breath while
  Claude works, an insistent double pulse with a marked row when it is waiting on an answer, and
  stillness when nothing is happening. Hover the section header for a legend. Clicking a row
  brings its window forward and switches to its tab.
- **A Recent section below Pinned** lists sessions you've used in the last few hours, so the one
  you were just in doesn't get lost in a folder. The window is configurable in Settings, the
  section itself can be switched off, and any row in it can be dismissed on its own.
- **A GitLab MR reference in a title or note now shows its status.** `!1267` renders as
  `!1267 (merged)` (or open, or closed), resolved through the `glab` CLI you may already have
  authenticated for the MR button; without `glab` it degrades to plain text.
- **Drag a session onto another worktree to move it there,** with a confirmation before anything
  happens on disk.
- **The branch switcher checks out an exact match on Enter**, instead of requiring a click into
  the list first.
- **An "Open in VS Code" button** on a session's hover card, next to the path.
- **Every assisted update now offers a copyable install command** — the .deb and AppImage on
  Linux, the .dmg on macOS — so a stalled or declined auto-install still leaves you with something
  to run by hand.

### Fixed

- **The Ubuntu "Open installer" button did nothing.** It ran a fixed ten-second wait and reported
  success regardless of what happened, so a slower launch — or one that never started at all —
  looked identical to a working one. Downloaded AppImages were also missing their executable bit,
  which is why even a prompt launch of the installer silently failed. Both are fixed: the button
  now waits on the process actually starting and reports what really happened.
- **Typing in the search box could freeze the whole app for seconds.** The content search ran on
  the main process's thread, and a one- or two-character query made the index scan every word
  beginning with those letters — measured at 7.7 seconds for a single letter. Because keystrokes
  reach a window through that same thread, typing stopped dead and the characters all appeared at
  once when it finished. The search now runs on a thread of its own, so a slow one costs nothing
  but later results, and very short fragments no longer trigger the expensive scan.
- **A failed content search now says so** instead of quietly looking like a search that found
  nothing.
- **Search no longer lags as you type.** Filtering used to rebuild a pruned tree in the main
  process on every keystroke; it now runs in the window against a cached tree, and results are a
  flat list ranked by best match instead of a tree with branches pruned out of it.
- **Pasting into a terminal wrote the text twice**, and could leave a literal `^[[200~` sitting in
  the input. Reported on Ubuntu, where Chromium fires its own paste on Ctrl+Shift+V in addition to
  the one xterm already handles; paste now goes through xterm's own write path so it lands once,
  cleanly, on every platform.
- **Closing a window could crash the app**, from a closed-window handler that read the very
  `webContents` that had just gone away.
- **A session's hover card could be dismissed out from under you** when the sidebar reflowed
  underneath it — the Recent and Active sections changing the sidebar's height was enough to
  trigger it. The card now stays anchored to its row through a reflow.

## [1.17.0] - 2026-09-17

### Added

- **Layouts of up to four sessions in one window.** Rest the pointer on a session's split button
  in the sidebar, on the split button at the end of a tab strip, or on the small layout icon of a
  tab, and a picker shows eight layouts — single, two columns, two rows, three columns, a main
  pane with two beside it (either side), a top pane with two below, and a 2×2 grid. Click the spot
  you want the session in and it goes there; the other panes arrange themselves around it. The
  same picker is under **Arrange…** in the right-click menu of tabs and sidebar sessions.
- **A layout button** on the top-right pane changes the layout without moving anything.
- **Empty panes offer what to put in them** — your other open tabs first, then recent sessions,
  with a search — or can be closed.
- **Dividers between rows** as well as columns.

### Changed

- **Splitting stops at four panes.** A split with four panes already open opens the session as a
  tab in the next pane.
- **Closing a pane's last tab steps the layout down** — a grid becomes a main pane with two beside
  it, and so on — rather than leaving a gap.
- A plain click on a split button still opens the session to the side, as before.

## [1.16.0] - 2026-09-17

### Added

- **F2 renames a terminal.** Pressed in a bottom shell it opens the terminal list with that
  terminal's name ready to edit; pressed on the list it renames the terminal in front. The pencil
  button still works, and its tooltip now names the key.
- **Hovering a folder shows where it is.** A repository or worktree row raises the same card a
  session does, with the full path and a button to copy it. Session cards gained the same copy
  button beside their path.
- **Collapse all, per folder.** Hovering a folder that has worktrees beneath it shows a button
  that folds every one of them, leaving the folder itself open as a short list of its worktrees.
- **The sidebar can be hidden.** A button at the left of the search row folds it to a thin rail,
  whose button brings it back; View → Toggle Sidebar does the same (⌘B on macOS, Ctrl+Shift+B
  elsewhere — plain Ctrl+B is the shell's own key). Each window remembers its choice, and the
  search you typed is still there when the sidebar returns.

### Fixed

- **A running session moved to another window keeps running there.** Dragging a tab onto another
  window, or using Move into New Window, handed the other window only the session's id. A session
  started or forked in Apiary runs under a terminal id only the original window knew about, so the
  receiving window found nothing running and showed the session as stopped, while the process ran
  on with nothing showing it. A moved tab now carries its terminal, the view it was on and its
  bottom shells with it.

## [1.15.0] - 2026-09-16

### Added

- **A diagnostic log, off by default.** Settings has a Diagnostics section that switches on a
  local log, shows the folder it is in, opens it, and empties it. It exists because of a bug that
  could not be reproduced: "Open installer" failed on one machine with an Electron IPC message,
  every hypothesis about why was disproved in a container, and nothing in the app had recorded
  what it actually tried.

  - **Off means nothing is written** — no folder, no file. The section says what is recorded
    before you switch it on.
  - **Your conversations are never in it.** No prompts, no replies, no transcript text: not
    redacted, simply never passed to the logger. What is recorded is what Apiary did — terminals
    it started, git commands and how they ended, what the updater tried, which settings are on.
  - **Paths have your home directory replaced with `~`**, and anything shaped like an API key,
    a GitHub or GitLab token, a bearer header, a JWT or a `password=`/`token=` parameter is
    stripped before it is written. Every field is redacted on the way in, so no call site can
    forget to.
  - **Kept inside two limits you set** — how many days, and how much disk in total. Where they
    disagree the size limit wins, and the oldest files go first.

- **Every IPC handler failure is recorded**, with its channel and how long it ran. That is the
  instrumentation the "Open installer" bug needed and did not have: a channel name and a duration
  tell a handler that threw from one that never returned.

## [1.14.0] - 2026-09-16

### Added

- **A branch that another worktree already has is now an offer, not an error.** Checking one out
  used to fail with git's own sentence — "fatal: 'dev/1.0.12' is already used by worktree at
  '/…'" — leaving you to go and find that directory by hand. Apiary now says which worktree has it
  and offers the two things anyone wants at that moment: pull it there, or start a Claude session
  there. The worktree is found with `git worktree list --porcelain` rather than scraped out of the
  message, and the follow-up actions name the *branch*, never a path.

### Changed

- **The prompt trim is switched on, at one folder, for everybody.** It was already the default in
  1.13.2, and that default could never have reached anyone: the app rewrites the whole settings
  file every time its window is moved, so `terminalShortenPath: false` was already written down in
  every existing install, chosen by nobody. Settings files now carry a version and are migrated on
  read. A trim you switched on yourself, or a segment count you chose, is left exactly as it is.

### Fixed

- **"Open installer" no longer reports Electron's plumbing at you.** Pressing it could surface
  "Error invoking remote method 'apiary:update-open-downloaded': reply was never sent" — which
  says nothing about the installer sitting on your disk. The hand-off to the desktop is now
  bounded, so it always finishes one way or the other, and a failure says where the file is
  instead of quoting the IPC layer.

## [1.13.2] - 2026-09-15

### Changed

- **The README screenshot's live session no longer looks half-loaded.** The stand-in `claude` used
  to capture it printed a fixed block at whatever size the pty happened to start at, so its content
  stopped halfway down the pane with the input box floating in the dead space — while the
  transcript columns either side filled theirs. It now draws to the size of the pane and keeps its
  composer on the last row, the way a real session does, and redraws when the pane is resized.

## [1.13.1] - 2026-09-15

### Fixed

- **Dragging a tab onto another window did nothing.** The first version of the gesture assumed the
  window being dropped on would receive the drag — and it does not: an HTML5 drag started in one
  Electron window delivers no `dragenter`, `dragover` or `drop` to any other, so the receiving
  window never hears about the gesture at all. Where a tab went is now decided in the main process
  from where the pointer was released, measured against the windows' own bounds, and the receiving
  window is told to take it. Released over the window it came from, nothing happens; released over
  no window, it becomes a window of its own.

## [1.13.0] - 2026-09-15

### Added

- **Move a session into a window of its own.** Right-click a tab and choose *Move into New Window*,
  or drag it out of the window and drop it on the desktop. The window that opens has no sidebar —
  the conversation and its shell get the whole screen, which is the point of tearing it off.
- **Drag a session tab from one window to another.** Two Electron windows are two OS windows, and
  HTML5 drag data does not survive the crossing, so the tab being dragged is held in the main
  process for the length of the drag and the receiving strip asks for it. The tab leaves the window
  it came from: it is a move, not a copy. Opening the same session in two windows from the sidebar
  still opens it in both, deliberately.
- **Fork a session**, from the right-click menu on a tab or on a sidebar row. The fork starts as a
  copy of the conversation so far and opens *beside* the original, titled `fork: <original>`; the
  original is untouched.
- **A terminal that arrives late is caught up.** The main process now keeps a bounded buffer of
  each terminal's recent output and replays it to any view that attaches afterwards. Before this,
  a session opened in a second window — or a tab moved into one — got an empty terminal, and a
  program sitting at a prompt may never print again, so it stayed empty.
- **The prompt-shortening setting shows a worked example** of what it will do to a real worktree
  path, so the effect of "keep the last N folders" is something to look at rather than to reason
  about.

### Fixed

- **A merged merge request no longer disappears.** `glab mr list` returns only *open* merge
  requests unless told otherwise, so the moment one merged it vanished from the answer and the bar
  offered to create a second merge request for a branch that had already landed. Merge requests are
  now asked for in every state, and merged and closed ones get their own glyph and their own word
  in the tooltip.
- **"Open installer" did nothing on Ubuntu.** A stock 24.04 desktop registers no handler for a
  `.deb`, and `shell.openPath` on one reports success having done nothing — so the button was dead
  and its error fallback could never fire. A downloaded `.deb` is now revealed in the file manager,
  and the banner offers the `sudo apt install …` command that actually finishes the job.
- **The download banner no longer tells Linux users to drag Apiary into Applications.** What to do
  with a downloaded installer is decided where the platform is known, and travels to the banner as
  words.
- **The shortened prompt reaches the session's own terminal**, not only the shell tabs — the
  setting was wired into one and not the other, so it looked broken to anyone who tried it where
  they actually work.
- **A shell open in two windows is no longer killed by the second one.** Shell tab ids are minted
  per window and the first is always `1`, so a session shown in a second window asked for the very
  pty the first was using — and spawning over a live pty kills it. A build, a `tail -f` or an
  editor running there died silently. The second window now attaches to the running shell.
- **Forking from the "already running elsewhere" dialog attached the terminal to the wrong
  session.** `--fork-session` makes Claude write a *different* session, but Apiary keyed the
  terminal by the original's id: the original's transcript never moved, the fork turned up later as
  a row with no terminal behind it, and pressing Resume on it started a second process. Forking is
  now its own operation rather than a flag on resume.

### Changed

- **The prompt trim keeps one folder by default, not two.** Measured against bash: on
  `~/projects/thing.worktrees/pipeline-issues`, two folders keeps
  `thing.worktrees/pipeline-issues` — almost the whole path. The last component is the one that
  says which worktree you are in. (Existing installs keep whatever they have set.)
- **Whether a session has a terminal is now asked of the main process** rather than remembered per
  window, so a second window knows about a session the first one started.

## [1.12.1] - 2026-09-14

### Fixed

- **"Check now" appeared to do nothing.** On a build with no updater — running from source, or a
  platform without one — the press was swallowed in the main process, which pushes no status back,
  so nothing on screen changed. The button is now disabled there, with the reason beside it. Where
  a check *can* run, its answer is shown next to the button that asked for it: the banner the
  pushed status feeds is drawn behind the settings dialog's backdrop, so an answer that only ever
  appeared there was invisible to whoever pressed the button.
- **A secondary button next to a primary one looked shorter than it was.** Both measure the same
  26px; the outlined one was drawn *darker* than the panel behind it, so it read as a hole rather
  than as a block, and a hole beside a solid fill does not look like the same size. Buttons now
  sit a step lighter than their panel and fields a step darker — a button is on top of the page, a
  field is cut into it — which is the distinction the old single surface was missing.

## [1.12.0] - 2026-09-14

### Added

- **One design system for every control.** Height, padding, corner radius and focus ring are now
  tokens alongside the colours at the top of `styles.css`, and every button in the app resolves
  them through a single base rule (`.btn`, plus the container-scoped aliases the existing dialogs
  use). Theming was always the plan for the colours; this extends the same promise to shape and
  size, so "buttons are too tall" is one edit rather than a search through forty rules.
- **Refresh says what it found.** Pressing Refresh raises a notification — how many sessions the
  rescan added, or plainly that there were none. A rescan usually changes nothing visible, so the
  only feedback before this was a spinner stopping, which is indistinguishable from a button that
  does nothing.

### Changed

- **A new refresh icon**: two arrows chasing each other round a circle, the shape every browser's
  reload button uses. The old single arc with one arrowhead read as a circle with an arrow stuck
  in it.
- **Checkboxes are drawn by the app**, not by the platform. An unchecked native checkbox is a
  white box, which in a dark panel is the brightest thing on screen and reads as a text field;
  a checked one was drawn in the *OS* accent colour rather than Apiary's.

### Fixed

- **"Update settings" in the update banner opens the Updates section.** It opened Settings on
  Sessions, three clicks from anything the button names, which reads as the button being wired to
  the wrong thing.
- **Buttons that looked like they came from another application.** The update banner's buttons and
  Settings' "Check now" and "Rebuild index" carried no styling at all, so Chromium drew its native
  macOS control — white, and a different size from everything around it. Between the app's own
  button rules there were four different paddings, which is why a Cancel and a Save sitting side
  by side were visibly different heights.

## [1.11.1] - 2026-09-14

### Added

- **Plugins declare their own settings, and Settings draws them.** A plugin says what it takes — a
  text field, a checkbox, a number, each with a label and help — and the Plugins section renders it
  under that plugin, saving it namespaced by plugin id. A new plugin gets a working, consistent
  settings panel without the dialog knowing anything about it, and everything configurable about
  plugins stays in one findable place instead of spreading into sections named after individual
  integrations.
- **A target branch for new merge requests**, the first such setting. Left empty, GitLab picks the
  project's default branch as before; set to `dev/1.0.12`, the new-merge-request form opens with
  that as the target. The empty case leaves the parameter out of the URL entirely rather than
  sending a blank one, which GitLab would take as the answer.

### Fixed

- **The sidebar hover card and the session bar disagreed about the branch.** The card showed the
  branch recorded in the session's JSONL when it ran; the bar shows the branch the folder is on
  today. Both were true and both were labelled "Branch". The card now leads with the live branch —
  the same one the bar shows — and names the other "Ran on", only when they differ.
- **Changing a plugin setting no longer leaves its button briefly stale.** The cache was cleared on
  a settings change, so the bar had nothing to show until a fresh lookup landed, and in that gap a
  click still carried the URL computed under the old setting. Cached answers are now recomputed in
  place, and a lookup asked for while one is running joins it rather than being handed the stale
  answer it was trying to get past.

## [1.11.0] - 2026-09-14

### Added

- **A merge-request button on the session bar.** When the branch you are on has a GitLab merge
  request, the bar shows it by number (`!1255`) and clicking opens it in your browser. When it has
  none, the button offers to create one and opens GitLab's own new-merge-request form with the
  branch already chosen — the title, description and reviewers belong in GitLab, not in a button.
  Merge requests are looked up with `glab`, GitLab's own CLI, so **Apiary never holds a token of
  yours**: it uses the login `glab auth login` already made, including on self-hosted instances.
  Without `glab` the "create one" half still works, since that needs nothing but the git remote.
- **The bar takes plugins.** The merge-request button is the first thing on that bar Apiary itself
  has no business knowing about, and it will not be the last, so the bar now takes contributions
  instead of growing another hardcoded button. A plugin answers one question — given this folder
  and this branch, what would you put on the bar? — and describes a button rather than returning
  markup; what a click can do is a fixed list, checked in the main process. Plugins are listed and
  switched on and off in a new Plugins section in Settings.
- **A setting to shorten the path in terminal prompts.** A worktree path takes most of a narrow
  terminal's first line before anything is typed, and the part that identifies it is the end.
  Apiary can ask the shell to keep only the last few folders, using bash's own `PROMPT_DIRTRIM`, so
  the rest of your prompt — its colours, its git segment, its shape — is untouched. Applies to
  terminals opened from then on. zsh has no equivalent variable and is left alone, which the
  setting says.
- **A copy button beside the branch in the sidebar hover card.**

### Changed

- **The sidebar hover card appears below the row instead of beside it.** Beside meant it covered
  the sessions either side of the one being pointed at — exactly the rows being compared against
  it. It also stays up while the pointer moves onto it, so the copy button can actually be reached.

## [1.10.2] - 2026-09-12

### Fixed

- **A saved note was never indexed, and Rebuild index did not help.** A settings save whose
  payload did not carry a given field wrote `undefined` over that setting. `undefined` is falsy,
  so note search switched off inside the running process and took the note index with it — that
  being what switching it off is meant to do — and `JSON.stringify` then dropped the key on the
  way to disk, leaving `settings.json` still reading `true`. Nothing about the state was visible
  from the outside, which is why the checkbox looked right while nothing was indexed. A field the
  payload does not carry now means "leave it alone", never "off", and the two search settings
  ignore anything that is not a boolean.

### Note

- If your notes are not being found, restart Apiary once: it re-indexes every note it has at
  startup, and this release stops the state going wrong again.

## [1.10.1] - 2026-09-12

### Fixed

- **A row with a note showed two note icons while hovered** — the mark saying one exists, beside
  the button for editing it, as near-identical glyphs. The mark now steps aside on hover the way
  the timestamp already does; the button is drawn filled when there is a note, so nothing is lost.

## [1.10.0] - 2026-09-12

### Added

- **Notes on sessions.** Hovering a session in the sidebar reveals a note button; the note you
  write there — what you were chasing, the ticket, the merge request you had open — shows in the
  row's hover card, and a small glyph marks the sessions that have one so they can be picked out
  of the list at a glance.
- **Notes are searched from the search box.** A note saying `nightly pipeline failure, MR !1257`
  is found by `nightly`, by `!1257` and by `1257`, the same identifier-first tokenising the
  transcript search uses. A note becomes searchable the moment it is saved rather than at the next
  index pass.
- **Search settings has a switch for it.** Turning note search off empties the note index — an
  index of things the user asked not to be searched should not sit on disk — and leaves the notes
  themselves untouched and still shown on hover. Turning it back on repopulates from the notes,
  which is instant: notes are indexed separately from transcripts, so neither setting can make the
  other re-read a session file.

## [1.9.1] - 2026-09-12

### Fixed

- **The empty panel beside the session came back after splitting and closing.** Dragging a divider
  gives the two columns weights that add up to two — 0.6 and 1.4, say — and closing one left the
  survivor growing by 0.6. Flex hands out only that fraction of the row when the growth factors add
  up to less than one, so the column took 60% of the width and the other 40% stayed empty
  background. The weights are now normalised to the number of columns on the way to the layout,
  which keeps the ratio you dragged and always fills the row.
- **A tab's close button could still be hidden.** Making it always painted was not enough: tabs
  kept their full width in a strip that scrolled with an invisible scrollbar, so once they outgrew
  the strip the last one was sliced through and its close button was past the edge. Tabs now shrink
  to share the strip, the active tab is scrolled into view when there are more than fit, and the
  strip has a hairline scrollbar so an overflow reads as scrollable rather than broken.
- **The session hover tooltip never really appeared.** It was a `title` attribute — correct
  content, and a test that passed on the strength of the attribute existing, while in use the OS
  tooltip took a second to show up in the system style. It is a proper hover card now: path,
  branch, last active and a note when the folder is gone, after a short delay, drawn beside the
  row and able to overhang the sidebar.

## [1.9.0] - 2026-09-12

### Added

- **Apiary updates itself.** It checks GitHub for a newer release on a schedule (every 6 hours by
  default), and offers what it finds in a strip above the workspace — never a dialog over what you
  are reading. *Check for Updates…* in the Apiary menu (Help on Linux) asks on demand and reports
  the answer either way. A new Updates section in Settings holds the schedule, an auto-download
  option, pre-release opt-in, the running version and when it last checked.
- **What the update button offers depends on what the build can actually do.** A Linux AppImage
  installs the update and restarts into it. An unsigned macOS build cannot — macOS will not let an
  app replace itself unless it is signed with a Developer ID certificate — so it downloads the
  .dmg, verifies it against the checksum in the release, and opens it for you to drag into
  Applications. The reason is on screen before you press anything, rather than after a download
  that could not have worked. Signing the app later turns macOS into a silent update with no code
  change.
- Skipping a version stops it being offered; the next release is offered as normal, and a check you
  ask for still answers honestly about the version you skipped.
- Releases now carry `latest-mac.yml` / `latest-linux.yml` and a macOS `.zip` beside the existing
  installers. These are what an installed copy reads to discover a new version.

### Changed

- **The pinned sessions and folder groups are shared by every window.** They describe how you have
  organised your sessions, not how one window is arranged, and a second window that opened with an
  empty sidebar was the same workspace with the shelves emptied. Pinning in one window now shows up
  in the other as it happens. Tabs, column widths and the selected session stay per-window.
- **A tab's close button is always visible**, rather than appearing on hover. On the tabs it was
  hidden, the right-click menu was the only way to close anything.

## [1.8.2] - 2026-09-11

### Added

- A tab can be dragged from one column into another, landing where it is dropped. Dragging a
  column's last tab away closes that column rather than leaving it empty.

### Fixed

- **Dragging a tab onto another column did nothing.** A tab strip only became a drop target for a
  drag that had begun inside itself, so a tab from a different column found nothing to land on and
  snapped back. Both strips now read the drag from its payload type, and the drop is one gesture
  whether the tab stays in its column or moves. (The earlier "drag to first position" fix was real,
  but it only ever applied within a single column — which was not the drag being attempted.)
- **A worktree could not be reordered inside a grouped repository.** The drop landed on the row and
  then bubbled to the enclosing group, whose handler wrote back the whole arrangement as it had
  been before the drop — undoing the reorder a moment after it happened. A drop on a row now stops
  there, and a group only accepts the top-level folders it can actually hold.
- **Clicking a terminal in the shell list and then pressing an arrow key drew a box around the row
  you had clicked.** Keyboard focus stayed on that row's button, so the first keypress brought out
  Chromium's own focus ring — around a row the selection had already moved off, and looking just
  like the rename field a row turns into. Focus now belongs to the list itself, with the selected
  row named through `aria-activedescendant`.

## [1.8.1] - 2026-09-11

### Added

- A `CLAUDE.md` for whoever works on this next: the native-module ABI trap and what its failures
  look like, the `ELECTRON_RUN_AS_NODE` error that looks nothing like its cause, why prompt delivery
  waits for the TUI, why the search tokeniser splits on punctuation, and the two bugs that were
  "fixed" from plausible explanations before anyone measured.
- Hovering a session in the sidebar shows where it ran, its branch, and when it was last active —
  everything the row itself has no width for.
- Terminals in the shell list reorder by dragging, like everything else in the app.
- A repository's worktrees reorder within their folder, not just the top-level folders.
- Groups reorder by dragging one heading onto another, as well as from the menu.

### Fixed

- **Dragging a tab to the first position did nothing.** Drops landed *on* a tab, so "before the
  first one" was a position no target corresponded to. Dropping now inserts before or after
  depending on which half of a tab you are over, which is what makes both ends reachable.
- **A folder could not be dropped into an empty group.** Only the heading accepted the drop, and an
  empty group is a heading plus a line of placeholder text — so the case that needs dragging most
  had the least to aim at. The whole group is the target now, and highlights as you drag over it.
- **The git menu opened at the opposite end of the pane from the button that opened it.** It was
  anchored to the whole toolbar, whose left edge is the far left of the pane, rather than to the
  "..." button. It is now clamped to stay on screen from either end.
- **Arrowing onto a terminal in the shell list looked like it had started renaming it** — the focus
  style was a full box outline, which is exactly what a row becomes when renamed. It is an accent
  bar down the leading edge now.
- The README screenshot's session pane no longer wraps mid-sentence or runs its rules past the
  edge of the column.

## [1.8.0] - 2026-09-11

### Added

- **Search inside conversations**, not just titles. Typing in the sidebar's search box now matches
  what was actually said in a session — a merge request like `!1257`, a ticket like `#2902`, a
  branch name, a phrase you half remember. Tokenisation is the whole trick: punctuation is split
  on rather than kept, so `!1257` and `1257` find the same session, and `2260-remove-prefill`
  matches whole *and* by any word in it. Keeping `-` as a word character would have made that one
  indivisible token that `prefill` could never find. The index lives in a database of its own —
  it is derived data, rebuildable from the JSONL at any time — and is kept up to date
  incrementally, skipping unchanged files without opening them, yielding to the event loop between
  files so it stays out of the way. Settings > Search turns it off, says how much is indexed, and
  can rebuild it.
- **Top-level groups in the sidebar**, so months of folders can be filed away instead of scrolled
  past. Right-click a folder for "New group from this folder…", then rename, reorder or delete the
  group from its own menu; drag other folders onto it to file them too. Deleting a group frees the
  folders under it rather than taking them with it. Modelled on the simple-worktrees VS Code
  extension, since that is the interaction people already know.
- **Drag to rearrange**: top-level folders, pinned sessions, and the session tabs in a column all
  reorder by dragging, and stay as you left them across restarts. A folder Apiary has not seen
  before sorts to the bottom rather than into the middle of an arrangement made on purpose.
- **Several windows.** File > New Window opens another workspace over the same sessions. They
  share one store and one set of terminals — the same session in two windows is one process, not
  two — but each window keeps its own tabs and columns, so a second window is not a copy of the
  first. Terminal output is delivered to every window rather than only the focused one, so a
  background window is never left frozen.
- **Copy and paste in the terminal.** Ctrl+C copies the selection when there is one and still
  interrupts when there is not — the single most important key in a terminal keeps working.
  Ctrl+Shift+C always copies, Ctrl+Shift+V (Cmd+V on macOS) pastes, and right-click gives
  Copy/Paste/Select all/Clear. This runs through xterm's own key hook, the only place a key can be
  swallowed before it reaches the process.
- **Right-click a tab** to pin that session to the sidebar, or close it.
- **Arrow keys move between shells** in the shell list, switching as they go.
- **The sidebar follows what you are looking at**: switching to a tab opens the folders above that
  session and scrolls to it, so you can see where in months of history it lives. Settings >
  Sidebar turns it off. It only ever scrolls when the session changes, so it cannot fight you
  while you are scrolling by hand.

### Changed

- Clicking a session that is already open focuses it where it is, instead of opening a second copy
  of the same conversation in the current column — which was indistinguishable from a split.
- The README screenshot now shows a live Claude Code session in one pane alongside transcripts in
  the others, rather than three transcripts. `npm run screenshot` resumes a session against a
  stand-in `claude` that prints a fixed, believable session, so the picture stays deterministic and
  needs no API key.
- The three separate right-click menus (tab strip, terminal, sidebar) are now one component.
- e2e launches strip `ELECTRON_RUN_AS_NODE`. Anything that runs Electron's binary as a plain Node
  interpreter sets it, and it is inherited by every launch afterwards — which made the whole suite
  fail with "Process failed to launch", an error that looks nothing like its cause.

## [1.7.2] - 2026-09-11

### Fixed

- **A message sent from the chat box could arrive unsent, needing a second Enter by hand** — with
  any images in it left as a raw path rather than picked up as attachments. Sending to a stopped
  session resumes it first, and the pty exists a good second before `claude` is listening; the
  message was written straight into that gap. What handles it there is not the program but the
  terminal's line discipline, which is still in canonical mode: it buffers the input by line and
  translates the carriage return that submits into a plain newline (ICRNL). The message then
  surfaced in the input box once Claude started, sitting there, its send having become a line
  break — and, never having been seen as a paste, with its image paths never recognised.

  Delivery now waits for the program to take the screen (which is also when it puts the terminal
  into raw mode) and for its output to settle, before writing anything. The return that submits
  likewise waits for the paste to be taken in rather than following a fixed delay — measured at
  ~20ms on an idle session but ~90ms on a busy one, so the previous fixed 50ms was a guess that
  happened to hold only when the session was idle.

  Covered by a test that runs a stand-in for a slow-starting full-screen program and asserts the
  prompt arrives whole and its return arrives as a return; verified separately against the real
  `claude`, where the old code fails this and the new code passes.

## [1.7.1] - 2026-09-10

### Added

- **Chat with Claude from the transcript.** A message box sits under the conversation, so replying
  no longer means switching to the raw terminal. It is not a second conversation: what you type is
  delivered into the very same `claude --resume` process the Session tab shows, as a bracketed
  paste followed by a return — so a multi-line message arrives whole instead of submitting at its
  first newline, and the session's own transcript stays the single record of what was said.
  Sending to a session that isn't running resumes it first.
- **Paste images into the chat box** — or drop them in. Each becomes a thumbnail you can click to
  see full size, and can be removed before sending. Images are written to Apiary's own data
  directory (never into your repository), and the message carries their paths, which is how Claude
  gets to read them.
- **Images render in the transcript too**, past and present: the reader used to discard image
  blocks entirely, so a conversation that included a screenshot showed a gap where it had been.
  Images sent from the chat box are shown back as pictures rather than as the bare path.
- A model picker beside the send button, which types Claude Code's own `/model` command into the
  session.
- **A real settings page.** Two panes — a section list and the section's contents — driven by one
  array, so a new group of settings is an entry in that array rather than another switch appended
  to a growing list. Sessions and General to start with.
- **Automatically import all sessions** (Settings > Sessions). Every discovered session is imported
  without being picked by hand: on startup, and on every rescan — which means the Refresh button
  and the file watcher both honour it, not just one of them. The import dialog says so rather than
  presenting an empty choice.
- **Check for new sessions periodically** (Settings > Sessions), with an interval you set. Apiary
  already notices session files as they change; this is for the rest — a session started in a
  terminal outside the app now appears on its own. Off by default, because each scan shells out to
  git once per project.
- The import dialog can be dragged wider from either edge, and remembers the width. Session titles
  and folder paths both run long, and a fixed-width dialog ellipsized exactly the part you opened
  it to read.
- Hovering a session in the import dialog shows its full title and when it was last active.
- A single checkbox selects every session listed. It follows the search box, so it can never
  quietly select rows you had filtered out of view.
- Escape closes the import dialog and the settings dialog, as it already did the branch picker.

### Changed

- **The e2e suite now runs off-screen by default**, so a run no longer takes the machine over for
  minutes at a time. The window is simply never shown; the renderer still lays out and responds
  exactly as before, because Playwright drives it through the debugging protocol either way.
  Background throttling is disabled for hidden windows, since a throttled window stops servicing
  the animation frames the terminal and transcript rely on. Set `APIARY_HEADED=1` to watch a run —
  worth doing when a failure is easier to see than to read. `npm run screenshot` always runs
  visible, since a picture of the app is its entire output.

### Fixed

- **Sending from the chat box needed Enter twice.** The trailing return that submits a message was
  written in the same tick as the bracketed paste it follows; Claude Code's own TUI would show the
  text land in its input box but not treat that immediate return as "submit", requiring a second,
  manual Enter to actually send. The return is now written on its own tick after a short beat, which
  gives the TUI time to finish processing the paste first. (Superseded by 1.7.2: this was a real
  ordering constraint but not the cause of the reported problem, and it did not fix it.)
- **A dialog opened from one column is no longer painted through by the next column** — the
  "transparent" merge-branch popup. `.modal-backdrop` carried no `z-index`, and a modal is
  rendered inside whichever column opened it, so the columns to its right (which contain
  positioned boxes of their own) painted straight over it.
- **No more empty column left stranded beside the real ones.** Closing a tab could empty a column
  without removing it, depending on which of several routes did the closing — the one behind a
  pending session's process exiting did not. Every column update now goes through one place that
  drops an emptied column unless it is the last one, so it cannot be forgotten again.
- A column can no longer be dragged, or squeezed, down to an unusable sliver.

## [1.5.0] - 2026-09-10

### Added

- A "..." menu on the shell pane's toolbar, grouping the git commands the way VS Code groups its
  own instead of spreading them across the toolbar as ever more icons: Pull, Push, Fetch, then a
  **Branch** submenu (Checkout to..., Create Branch..., **Merge Branch...**), then Copy Branch Name.
- **Merge a branch you pick** into the current one, from Branch → Merge Branch. It reuses the same
  searchable list of branches, remotes and tags the branch switcher already had. A conflicting
  merge reports git's own CONFLICT text and deliberately leaves the tree mid-merge — the shell
  directly below the toolbar is where you resolve it, and aborting would throw away the one state
  from which that is possible.
- A split button on the tab bar, so a session already open in a column can be split into a column
  of its own without going back to the sidebar to find its row.
- Draggable dividers between session columns. Widths are kept as proportions, so resizing the
  window redistributes the columns as you left them rather than leaving a fixed column with a gap
  beside it; a column cannot be dragged below a usable minimum.
- Scrollbars have arrow buttons at both ends again. Without them a list could only be dragged or
  paged, with no way to nudge it when the row you want is one line out of view.

### Fixed

- **The bottom of a terminal is no longer cut off** — the real cause this time, found by measuring
  rather than guessing. `.terminal-tab-view` was a plain block, so the terminal host's `flex: 1`
  was inert and its height fell back to `auto`, i.e. to xterm's own content. FitAddon measures that
  host to decide how many rows fit, which made the measurement self-referential: it reported the
  size the terminal already was instead of the size available to it, so the row count never came
  down and the excess was clipped. Measured before the fix: a 352px-tall terminal inside a 167px
  row, its last ~11 rows rendered below the bottom of the window, and no reaction at all when the
  pane was made smaller.
- A long branch name no longer wraps the shell toolbar over two or three lines in a narrow column,
  taking that height from the terminal underneath it. The toolbar is one row tall, always, and the
  branch label ellipsizes.
- The transcript catches up to the newest message when you switch back to it from the live session.
  It was already following along while hidden, but a hidden element cannot be scrolled — the
  deferred scroll was consumed and discarded there, so switching back landed you on the oldest
  message rather than on what the session had just said.
- A folder in the import dialog whose every session is already imported now shows as checked
  rather than unchecked, and a partly-selected folder shows the tri-state dash instead of claiming
  to be one or the other.
- Escape closes the branch switcher, from any of its steps.

## [1.4.0] - 2026-09-09

### Fixed

- The shell pane no longer overflows off the bottom of a short window. It used to be a rigid,
  fixed-height box (`flex: none`); on a window too short to fit it at its full requested height,
  the excess silently ran past the bottom edge and got clipped there — the last line or two of a
  terminal, or the tail of the open-terminals list. The pane now shrinks to fit, down to a floor
  that always keeps its own toolbar reachable.
- Switching to a session tab that has never had its own shell — while the shell pane is already
  open from a different tab in the same column — now spawns one automatically instead of leaving
  the pane rendering nothing. `shellOpen` lives at the column level, not per tab, so this used to
  require a Hide-shell/Show-shell round trip to notice the pane was actually open.
- The sidebar's Refresh button no longer visibly shrinks while it spins. It used to swap its whole
  "Refresh" label out for a bare spinner glyph, which changed the button's width; the label now
  stays put and only the icon inside it spins.

### Added

- A rename button next to the trash button on hover, for every terminal in a session's shell —
  with several terminals open there was previously no discoverable way to tell them apart or clean
  them up beyond double-clicking a label to rename it, or a hard-to-notice trash icon.
- A screenshot of the app in the README, above Features — three sessions open side by side, each
  with its own shell, alongside the sidebar's pinned and grouped sessions. Regenerate it with
  `npm run screenshot` (`scripts/screenshot.spec.ts`), whenever a change is significant enough
  that the README's picture should catch up.

## [1.3.0] - 2026-09-09

### Added

- Nothing fails silently any more. Every failure — a git push that was rejected,
  a shell that wouldn't spawn, a rejected promise nobody caught — appears as a
  notification in the bottom-right corner, with the message in plain words and
  the raw error (stack included) folded away behind a "Details" toggle and a Copy
  button. Errors stay until dismissed; confirmations and information time out on
  their own. One reusable channel, four kinds (error, warning, info, success), so
  anything added later has somewhere to speak from.
- A crash while rendering is caught and shown in place instead of leaving a blank
  window. Each session column has its own error boundary, so a session that fails
  to render fails inside its own pane and leaves the sidebar and the other columns
  working; a crash above that level still gets a readable pane with the stack and
  a Reload button, never an empty screen.
- Pin a session from its row to lift it into a Pinned section at the top of the
  sidebar — collapsible from a chevron, like a folder, and remembered across
  restarts. A pinned session moves rather than being copied, so the sidebar never
  lists the same session twice.
- The install prompt now lives in [docs/install-prompt.md](docs/install-prompt.md)
  as a file containing nothing else, so it can be copied with the file view's own
  copy button instead of by dragging across part of the README (which is 55 lines
  shorter for it).

### Changed

- A session row's age moves to the very end of the row and gives way to the row's
  buttons on hover, so the two take turns in the same strip instead of the buttons
  permanently reserving width from the title.
- A missing transcript file says so in a sentence — "This session's transcript
  file is no longer on disk: …", which is what happens when the worktree a session
  ran in is deleted — rather than rejecting with Electron's IPC wrapper around
  Node's `ENOENT: no such file or directory, stat '…'`. The transcript pane shows
  it in place, with a Try again button.
- `git pull`/`git push` from the toolbar now confirm that they worked. Both are
  silent on success at the git level, which read as the button having done nothing.
- Failures raised inside a session column go to the notification stack rather than
  a banner inside that column, which was invisible the moment you switched away.

## [1.2.0] - 2026-09-09

### Added

- Sessions open as tabs, and the sidebar's split button opens one in a column of
  its own beside the current one — as many columns as you like. Each column has
  its own tab strip, its own session and its own shell, so a split gives you a
  second set of terminals rather than a second view onto one set.
- The search box has a clear button, and import folders collapse from a chevron so
  ticking one folder no longer means scrolling past all of its sessions to reach
  the next.
- Every colour now resolves through a design token, and the terminal reads those
  same tokens at mount, so a future theme is one redefined block rather than an
  edit to every rule.

### Fixed

- Ubuntu 24.04: the `.deb` no longer aborts on launch with a chrome-sandbox error.
  electron-builder's stock postinst decides whether the SUID helper is needed by
  testing user namespaces as root at install time, where 24.04's AppArmor
  restriction doesn't apply — so it skipped the SUID bit the app then needed as an
  unprivileged user. Apiary now ships its own postinst that always sets it.
- macOS: the installed app's icon no longer sits on a grey plate. macOS 26 masks a
  packaged icon onto its own tile, which a transparent-cornered icon shows through;
  the macOS icon is now full-bleed. (Dev mode was always fine — it sets the Dock
  image directly and bypasses that treatment.)
- The transcript follows a running session live instead of freezing at whatever was
  on disk when it was opened, and opens at the newest message rather than the oldest.
- The shell pane is pinned to the bottom of the window; the editor area no longer
  scrolls the layout away when a terminal is open.
- The Hide/Show shell chevron rotates with the pane instead of always pointing down.
- "Show shell" no longer reopens onto a dead terminal after you have exited one —
  the exited terminal is dropped, so the next open starts a fresh shell.
- Switching to a terminal snaps it to the bottom, so a server that logged while you
  were elsewhere shows its latest output instead of a frozen mid-scroll view.
- Terminal scrollback survives switching session and hiding/reshowing the shell, not
  just switching between terminals.
- The branch label no longer goes stale after `git checkout` in the terminal below it.
- The "+" terminal button reveals the terminal list, so a new terminal is visibly a
  new terminal.
- The terminal rename field no longer draws Chromium's focus ring over its own border.

## [1.1.0] - 2026-09-05

### Added

- Git branch toolbar on the shell pane: shows the current branch (with
  ahead/behind counts), and buttons to pull, push, and copy the branch name.
- Branch switcher (VS Code-style quick-pick) opened from the branch button —
  search/filter local branches, remote branches, and tags; checkout a
  branch, create a new one (optionally from a picked base ref), or check
  out a ref detached.
- Multiple independent terminals per session: a "+" button opens another
  terminal alongside the session's default one, a side panel lists every
  open terminal for switching, and each can be renamed inline or closed.
- The shell pane's toggle button is now part of the same modular toolbar as
  the git and terminal controls, restyled to match.

### Fixed

- Switching away from a terminal tab and back no longer clears its
  scrollback — every open tab now stays mounted (just hidden) instead of
  being torn down when it's not the active one.

## [1.0.0] - 2026-09-05

Initial release.

### Added

- Sidebar listing every Claude Code session, grouped by the folder it started
  in, with git worktrees nested under their parent repository; fuzzy search
  narrows both sessions and folders as you type.
- File > Import Claude Sessions dialog — nothing appears until it's
  explicitly imported; ticking a folder also marks it for auto-import so
  later sessions there show up on their own.
- Transcript view rendering the full conversation as markdown, with tool
  calls/results collapsed into expandable blocks and subagent (sidechain)
  messages hidden by default.
- Resume any session in an embedded terminal running `claude --resume` in
  its recorded working directory, with conflict detection and an option to
  fork instead of a session that's already running elsewhere.
- Start a brand-new `claude` session directly from the sidebar via a "+" on
  any folder.
- Open a plain interactive shell alongside any session, in its own
  independent, resizable pane.
- Rename a session — including one just started but not yet resolved into a
  real session — with the custom title persisted and never overwritten by
  Claude's own later title generation.
- Remove a session from view without touching its transcript file on disk;
  it stays importable again at any time.
- Window bounds, sidebar width, collapsed folders, the selected session, and
  the shell pane's height all persist across restarts.
- App icon, and packaging for macOS (`.dmg`, arm64 and x64) and Linux
  (`.AppImage`, `.deb`).
