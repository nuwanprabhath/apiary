# Apiary

A desktop workspace for coding agents: Claude Code, Google Antigravity and, as previews, OpenAI's
Codex and OpenCode. Find a session on your machine, pick it up where it left off, and work on several
side by side, even on another computer.

![Apiary in its default Liquid Glass theme: a searchable sidebar with an Active section listing open sessions, Pinned and grouped sessions below it, and three sessions arranged in a layout — a chat in the large pane in the middle of a long run, with finished and pending tool calls, a thinking row, code and the working timer counting up above its message box; Claude Code's own terminal on the top right; and a chat on the bottom right where Claude asks a single multiple-choice question and the message box is folded away — with three fuzzy pets and the Claude plan-usage meter on the status bar along the bottom](docs/screenshot.png)

![Regent, Apiary's chief of staff, in a floating chat panel over a session pane: the earlier request "Open the session for !1175" with the matching session listed and a chip for the session it opened, which is open behind the panel, and the question "What auth did we design between core and wildobs?" answered in a short paragraph with two clickable session chips and a three-item bullet list; on the status bar below, the round Regent bee and MR desk honey pot badges, the desk's with an amber count and the text "2 MRs ready to approve"](docs/screenshot-regent.png)

*Regent, a chief of staff over all your sessions: ask it to find, open or answer from any of them. Beside it, the MR desk's honey pot says two merge requests wait for you.*

![Remote access: a window titled with the work machine's name and a remote badge in the title bar, its sidebar listing that machine's sessions grouped by project folder, and a chat session in the main pane with finished tool calls and a thinking row, the "/" typed in the message box showing the actions menu (chat settings, reload, schedule a message, then /clear, /compact, /context and /review) above the model pill, context meter and Stop button](docs/screenshot-remote.png)

*Remote access: run Apiary on your work machine and use it from home over SSH or Tailscale. This window is the work machine's sessions, chats and slash commands, live.*

## Why Apiary

- **Every session in one place.** Apiary finds the sessions your agents already have, groups them by
  the folder they started in and nests git worktrees under their repository.
- **More than one agent.** Sessions of different agents share one sidebar, one search and the same
  chats and terminals. A badge shows which agent runs each. Claude Code is always on. Google
  Antigravity, Codex and OpenCode are off until you switch each on, on its own page in Settings.
  Codex and OpenCode are **previews**: they were written from the programs' documentation and have
  not yet been tried with the real programs, so expect things to be wrong.
- **Hand work over.** Move a conversation from one agent to another with a note you can edit first,
  for example when a usage limit is reached. The old session stays as it was.
- **Ask, don't search.** Regent, an assistant that runs on Claude, knows your sessions: the merge
  requests and tickets they mention, and digests of the topics inside long ones. Ask it to open the
  right one, or to answer from them. It reads another agent's sessions only after you allow it.
- **Find it again.** Fuzzy search over titles and your own notes, plus Pinned, Active and Recent
  lists, so last month's session is a few keystrokes away.
- **Pick up where you left off.** Resume any session in its own working directory, in a terminal or
  as a chat. Both continue the same conversation, with one transcript.
- **Several at once.** Tabs, layouts of up to four panes, windows of their own, and a shell beside
  every session.
- **Your work machine, from home.** Open the Apiary on another computer over SSH or Tailscale, the
  way VS Code Remote-SSH works: its sessions, terminals and chats in a window here, arranged in
  the same groups and pins. Nothing listens on the network.
- **Regent can speak first.** Switched on, Regent notices a session waiting on you or a failed
  pipeline and offers the next step, in Apiary or in Slack. It acts on its own only through an offer
  you approved or a rule you kept, and it starts in a "would have" mode that only records what it would do.
- **Git where the session is.** Branch, pull, push and the merge request for each session's own
  folder, without leaving it.

## Features

- **Import on your terms:** nothing appears until you import it; a ticked folder brings in new
  sessions on its own.
- **Transcripts** rendered as markdown, tool calls folded away, images inline.
- **Chat** with a session while it works, with pasted or dropped images.
- **Start, rename, note, pin, hide** a session.
- **Schedule a message** for later. For agents other than Claude, Apiary has to be open at that time.
- **Usage limits** on the status bar, where the agent reports them. For OpenCode that is only the
  limits of its own Console.
- **Git toolbar** per session: branch switcher, ahead and behind, pull, push, and help when a branch
  is checked out in another worktree.
- **GitLab merge requests** for the current branch, and their status beside `!1234` in titles,
  through `glab` (no token stored).
- **Residents** (optional, in Settings → Residents): always-on agents, run on Claude, with a
  badge on the status bar, their own hours, and a chat panel. Right-click a badge for its quick actions, such
  as turning it off, its settings, or the kind's own.
  - **Regent** answers from all your sessions. Click the bee or press ⌘⇧Space, or press ⌘↵ in the
    sidebar search. It opens a session or answers with chips that open the ones it used, and keeps
    its history across restarts. It has Claude's full tools, asking permission in the chat as chat
    mode does. During its hours, a cheap model writes topic digests of your sessions, looking back
    as far as you choose and pausing when your 5-hour usage passes a level you set.
  - **The MR desk** watches the GitLab merge requests you review through `glab`: it reviews new
    ones, checks threads and tells you which are ready to approve. Its honey pot shows a count and
    a line when something needs you. Right-click it for Show the desk and Stats.
  - **Links find their session:** paste a merge request, issue or Jira link, or a ticket key, in the
    sidebar search to find the session that mentioned it.
- **Remote access** over SSH: hosts from `~/.ssh/config`, recent connections and Tailscale;
  reconnects on its own; starts Apiary on the work machine if it is not running; optional pairing
  code. On a Linux work machine, from an SSH shell:
  - `apiary --update` installs the newest release (sudo asks for your password in the terminal)
    and restarts the Apiary that is running, the way it was started.
  - `apiary --background` starts it with no window, even with nobody logged in to the desktop.
  - `apiary --update --background` does both.
  - After a restart with nobody signed in at the desktop, Ubuntu's login keyring is locked, and your
    Claude and Slack sign-ins are in it. Both commands then ask for your Ubuntu login password and
    unlock it, also for an Apiary that is already running.
  - Open Apiary on that machine's desktop later and it joins the background one: the same
    sessions, terminals and chats, with nothing restarted.
  - `apiary --install-service` keeps it running for good: a systemd user service that starts
    with the machine and survives logging out (`apiary --uninstall-service` removes it).
- **Open in VS Code**, locally or over Remote-SSH from a remote window.
- **Themes**, including Liquid Glass, or describe one and Claude designs it.
- **Pets** (optional): small 3D characters on the status bar that react to what your sessions are doing.
- **Remembers everything** across restarts: windows, layouts, tabs, and sessions that were running.
- **Keeps itself up to date** from GitHub releases.
- **Errors in plain words**, with the raw error a click away, and an opt-in diagnostic log that
  never records your conversations.

### What only Claude can do today

- **Fork a session** (OpenCode can too, in a chat), or drag it to another worktree.
- **Several accounts:** new sessions start in the default account from Settings, and any session can
  move to another one from its `/` menu or tab, without signing out anywhere else.
- **Continue by itself** when a usage limit resets (Codex can too), and send a scheduled message
  with Apiary closed.
- **Playbooks:** saved ways of working that sessions in a GitLab project follow.
- **Side questions** (`/btw`) and the MCP card (`/mcp`) in a chat.
- **Run Apiary's own helpers:** Regent and the other residents, the Slack connection's answers, topic
  digests, and the design of new pets and themes. They use your Claude plan whichever agent your
  sessions run on.

## Install

There's no signed installer yet, so the reliable way to get Apiary onto a
machine is to hand an AI coding agent with shell access (Claude Code, Cursor,
etc.) the install prompt:

**[docs/install-prompt.md](docs/install-prompt.md)** — open it and use the
file view's own copy button, then paste the whole thing into your agent.

It's kept as a file of its own, containing nothing but the prompt, precisely so
that copying it is one button rather than a careful drag across part of a page.

Once installed, Apiary updates itself: it checks for new releases and offers
them in the app. The prompt is still idempotent — running it again later
checks the installed version against the latest release and does nothing if
you're already up to date, or updates in place if you're not. If a GitHub release
exists for your platform it downloads the prebuilt artifact; otherwise (or if
none has been published yet) it builds from source instead, which always works
as long as the build requirements below are met.

## Requirements

To run a prebuilt release:

- macOS or Ubuntu 24.04
- `claude` (Claude Code) on your `PATH`, signed in. It runs Claude's sessions and Apiary's own helpers.

Optional, each for its own feature:

- `agy` (Google Antigravity) 1.6.1 or newer, signed in, for its sessions. Switch it on in
  Settings → Antigravity.
- `codex` (OpenAI Codex, preview) 0.180.0 or newer, signed in. Switch it on in Settings → Codex.
- `opencode` (OpenCode, preview) 2.6.7 or newer. Switch it on in Settings → OpenCode. Sign in to the
  provider of the model you want; with none signed in, your messages go to the free models OpenCode
  hosts.
- `git`, for branches, worktrees and the git toolbar.
- `glab`, signed in, for GitLab merge requests. The MR desk also needs `python3`.
- `ssh`, for remote access.

To build from source, additionally:

- Node 22.22.1 or newer (see [CONTRIBUTING.md](CONTRIBUTING.md) for the full dev setup)

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and the contributor workflow. Quick reference:

```sh
npm install
npm start             # run the app
npm test               # unit and integration tests
npm run test:component # renderer tests in headless Chromium
npm run test:e2e       # Playwright tests against the built renderer (off-screen; APIARY_HEADED=1 to watch)
npm run test:e2e:smoke # the ~1 minute subset that also runs in CI
npm run typecheck
npm run lint            # eslint, stylelint, markdownlint, shellcheck, dependency-cruiser
npm run screenshot         # regenerate docs/screenshot.png (the first README image)
npm run screenshot:regent  # regenerate docs/screenshot-regent.png (Regent and the MR desk, with stand-in claude and glab)
npm run screenshot:remote  # regenerate docs/screenshot-remote.png (needs Docker)
```

`npm run screenshot` launches the real app against a representative fixture (project
folders, a git worktree, sessions with human-sounding titles), opens three sessions in a
layout, and overwrites `docs/screenshot.png` — see `scripts/screenshot/screenshot.spec.ts`.
The two chat panes open on conversations written by `scripts/screenshot/stories.ts` and
continue them with `scripts/screenshot/fake-claude-chat.mjs` (one turn that never finishes,
one that ends in a question); the terminal pane runs `scripts/screenshot/fake-claude.sh`,
which prints a fixed Claude Code screen. The usage meter shows numbers fed through
`APIARY_FAKE_USAGE`, so no real account is asked. The real CLI needs an API key and a
network and would render something different every run, neither of which belongs in a
committed image. The script waits about a minute so the chat's timer reads over a minute.
`npm run screenshot:remote` makes the second picture for real: it builds and starts the
Docker test bed of `npm run test:remote` (an Ubuntu container running the built app as the
work machine), connects this machine's app to it over SSH, sends one message in a chat and
opens the `/` menu, then photographs only the remote window. The first run builds the image
(minutes, several GB; keep disk free). See `scripts/screenshot/remote.shot.ts`. The container's
`claude` is the same stand-in. It's a Playwright
script, not a test (it asserts nothing, and lives outside `tests/e2e` so
`npm run test:e2e` never runs it); run it by hand whenever a change is significant
enough that the README's picture of the app should catch up.

`postinstall` runs `scripts/fix-node-pty-permissions.mjs` automatically after
`npm install`. node-pty ships a small native helper binary, `spawn-helper`,
that it execs before exec'ing your shell; npm's tarball extraction doesn't
reliably preserve its executable bit, and without it every terminal spawn
fails with `posix_spawnp failed`. The script restores the bit, unconditionally
and harmlessly, every time dependencies are installed.

## Architecture

Apiary is an Electron app, so it has two halves:

- **The renderer** is the UI: one React page per window.
- **The main process** is Node: it owns every file, process and socket.

The renderer never touches the disk or starts a program. It can only make the calls listed in one
contract (`src/shared/ipc/contract.ts`), which preload exposes as `window.apiary`. Main checks
every argument against that contract before a handler runs. What Apiary shows comes from programs
and files outside it: the agents (`claude`, `agy`, `codex`, `opencode`) and their conversations,
`git`, `glab` and `ssh`.

In every picture, blue is the renderer, amber is the main process, and grey is outside Apiary.

![Overview: the renderer, preload, the main process and the programs it drives](docs/architecture/img/overview.svg)

**Three rules hold everywhere.**

- **A session's `.jsonl` file is the record.** Titles, working folder and transcript all come from
  there. Claude Code writes its own, and Apiary only reads them. For an agent whose files Apiary
  cannot read, Apiary writes a journal in the same format. Its other state (layouts, settings, pets,
  residents) is in versioned JSON files under its userData folder.
- **Main pushes, the renderer listens.** A renderer subscribes to a push (`ptyData`, `chatChanged`,
  `activityChanged` and others), and main sends each one only to the windows that show that
  session.
- **Every `claude` Apiary starts runs under its session's account.** An added Claude account is a
  config folder that Apiary passes as `CLAUDE_CONFIG_DIR`. It links back to the main one for the
  transcripts, settings, skills and plugins, and keeps only its own login. Terminals, chat,
  residents, pets and digests all start `claude` the same way. So moving a session to another
  account changes only who it signs in as, and every transcript stays in one place for the sidebar
  and search.

### Many agents, one Apiary

Whichever agent runs a session, you find it, open it, chat with it and search it the same way.

![Many agents, one Apiary: the same screens sit on one adapter per agent. The Claude adapter speaks stream-json to claude, which writes its own files. The Antigravity and OpenCode adapters share one ACP engine to agy and opencode acp, and the Codex adapter speaks JSON-RPC to codex app-server; Apiary keeps a journal for these three. OpenCode and Codex are marked as previews, and there is room for the next agent](docs/architecture/img/providers.svg)

- **The agents stay outside.** Apiary runs the program you installed. Each signs itself in, and Apiary
  never reads its login.
- **One adapter per agent.** It translates between that program and Apiary, and says what the agent
  can do.
- **One set of screens.** They ask what the agent can do, and do not offer what it cannot. A new
  agent needs a new adapter, not new screens.

To hand a conversation over, Apiary starts a new chat with the other agent and gives it a note. The
note carries what both sides said, shortened when it is very long, and goes only when you press
Continue. The details are in [docs/architecture/providers.md](docs/architecture/providers.md).

![A hand-over: a chat with one agent, a note you can read and edit, and a chat with another agent that starts from it](docs/architecture/img/handover.svg)

### Windows and tabs

Main owns every terminal and chat; a window only shows them. Two windows can show the same session,
both attached to the one process. A window that attaches late (a second window, a tab switched
back to) is caught up from a rendered snapshot of the screen, not by replaying old output. Dragging
a tab to another window, or out into a window of its own, moves the tab and leaves its process
running. Each window reports its panes and tabs, and main saves them, so a restart brings back the
windows, the layout and the sessions that were running.

![Windows and tabs: main owns every terminal and chat, windows only show them](docs/architecture/img/windows.svg)

### Terminals

A terminal pane is a real pty running the agent's own program through your login shell, for example
`claude --resume <id>`. Main keeps a second, headless copy of each screen. It reads that screen to
tell whether the session is running, waiting for you or idle. That status drives the tab's dot, the
sidebar and the pets.

![Terminals: xterm, the pty in main, the agent, and the activity read from the screen](docs/architecture/img/terminals.svg)

### Chat

Chat drives the same session without a terminal. Main runs the agent's program and talks to it over
stdin and stdout, and the adapter turns what it says into one `ChatState`. Main sends only the
fields that changed, to the windows showing that chat. The transcript still reads the `.jsonl`; the
streamed state only fills the gap until the file catches up. A permission request from the agent
shows up in the chat as a question.

![Chat: one message from the composer to the agent and back](docs/architecture/img/chat.svg)

### Remote access

The work machine runs its own Apiary, listening on a Unix socket in `~/.apiary` (nothing listens
on the network). The home machine reaches that socket through `ssh`'s socket forwarding, so
anything ssh can reach works: `~/.ssh/config` hosts and Tailscale. A remote window is an ordinary
renderer. Main forwards its remote calls over the socket, and they run through the same handlers
as a local window's. The work machine answers only calls marked safe for remote use.

![Remote access: a home window, an ssh socket forward, the work machine](docs/architecture/img/remote.svg)

### Resident agents

A resident (Regent, the MR desk) runs only on Claude: it is a long-running `claude` with its own
folder, hours and chat panel. It acts in Apiary through tools served by Apiary's own MCP server on
`127.0.0.1`. Its token names the resident, and the resident's kind decides which tools it may call.
No tool takes a file path. A kind is data: its prompt, tools, quick actions and cycle are one entry,
so a new kind needs no changes to the service or the UI.

Regent answers from two things built from your transcripts. The search index holds every session's
text plus its refs: the merge requests, issues and ticket keys it mentions, so a pasted link finds
its session by an exact match. Residents and digests use another agent's sessions only after you
allow it in Settings → Privacy. The topic digests are short summaries that a cheap model writes
during Regent's hours, pausing when your 5-hour usage passes the level you set. A search rebuild
never touches the digests, because they cost your quota to make.

![Resident agents: the MCP tools and the search index and digests they answer from](docs/architecture/img/residents.svg)

### Slack

Apiary can read your messages in one Slack channel per machine and act on them through Regent. It polls
Slack's Web API (no Socket Mode, so two machines never steal each other's messages). A top-level
message is a task: Regent finds or starts a session, passes your request on and reports milestones in
the thread. Permission prompts reach the thread as cards you answer by typing `allow`, `deny` or
`allow all`. Only your own member id is obeyed. See [docs/slack.md](docs/slack.md) and
[docs/architecture/slack-desk.md](docs/architecture/slack-desk.md).

### Pets

A pet is data, never code: parts from closed sets, plus colours and lines. Claude designs one
through `claude -p`, and every pet goes through `validatePet` before it is kept or drawn. A worker
in the renderer runs its behaviour, and three.js draws it. A pet reacts to the activity of your
sessions. Each pet lives in one local window, never a remote one.

![Pets: designed by claude, validated, stored, and run in the renderer](docs/architecture/img/pets.svg)

### What Apiary refuses to do

The security rules, in one place. Each is enforced by a check in the repo, listed in
[CLAUDE.md](CLAUDE.md).

- **The renderer never hands main a file path.** It sends an id, and main looks up the path
  itself, confined to the folder it belongs in.
- **No call skips the contract.** Every IPC argument is checked by the contract's guard before a
  handler runs, and only Apiary's own pages may call at all.
- **A remote window cannot reach the work machine's screen.** The work machine serves only calls
  marked safe for remote use. Anything that would open a dialog, a browser or the clipboard there
  is refused or answered at home.
- **A resident gets only its kind's tools.** Its token names it, the token is never on a command
  line, and no tool takes a path.
- **Pets and themes are data, never code.** `validatePet` and `validateTheme` are the only way in.
- **Apiary never reads an agent's login.** Each program signs itself in, and Apiary asks that program
  for its usage limits. The one sign-in Apiary keeps is a Claude token you paste in for an added
  account, sealed by the system keychain.
- **An update is installed only from a signed feed.** The app checks the release's signature before
  it trusts any hash in it.
- **The diagnostic log never records your conversations.**

The pictures are drawn by `scripts/diagrams/architecture.mjs`: edit one there and run
`npm run diagrams` to rewrite `docs/architecture/img/`. The details behind each picture are in [docs/architecture/](docs/architecture/), in the
`CLAUDE.md` file beside each subsystem in `src/`, and in the decision records in
[docs/adr/](docs/adr/).

## Packaging

Building installers for distribution (`npm run dist` and friends) is maintainer-facing detail —
see [docs/packaging.md](docs/packaging.md).

## How it works

Claude's sessions are found by scanning its config directory. Every other agent's are listed by its
own program, and Apiary keeps a journal of each in the same format, so everything after this point is
the same for all. The journal gets a conversation's text when you first open it, so until then search
finds that session by its title only.

Before it starts OpenCode, Apiary also reads OpenCode's configuration files. It keeps only the
permission rules and agent names, so that a session is not given more freedom than the mode shown,
and it does not start when it cannot read one. It cannot see rules set by an organisation, a macOS
profile or a plugin.

Metadata is read with bounded head and tail reads rather than parsing whole files, because session
files reach tens of megabytes. Titles come from the `ai-title` entries in the file. Working
directories are always read from the `cwd` field inside the JSONL, never derived from the directory
name, which is a lossy encoding of the path.

Nothing appears in the sidebar until you import it through File, then Import Sessions, which
lists the sessions of every agent Apiary has found. Ticking a folder also marks it for auto-import, so sessions you start
later in that folder show up on their own. A session you removed stays in that list, marked as removed, and
comes back only when you tick it itself.
