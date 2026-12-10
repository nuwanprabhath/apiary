# Playbooks — design

Release: one minor version (the next after 1.106.x). One feature: **playbooks**, saved ways of doing
things that Apiary's Claude sessions follow when the moment comes.

## The problem, in the maintainer's words

> When I start a ticket or task I have set of pre-instructions I give to the agent like in verbatim
> (basically copy paste) so I want them to be done in specific ways. Right now I've been copy pasting
> different prompts. It's not like I want agent to follow them all the time but when I want agent to
> follow them I should be able to refer to them easily or agent should be able to know them. The
> thing is I don't want them to add as skill to the repo in code some markdown file somewhere.
> Sometimes I change the inputs of these prompts […] where I change the runner. I want them to be
> part of settings in Apiary where users can give ways of doing things and they can simply go and
> change the prompt easily. Agents should be able to automatically figure out like okay human added
> reviewers to the MR now so I should follow that guidelines (and show it to me so I know its doing
> it). Or it could simply ask me should I do this now. […] This should be generic flexible thing.

The maintainer's three prompts are the first three playbooks and the acceptance examples (section 1.4).

## Decisions made with the maintainer (2026-12-10)

- **The agent notices the moment.** The session watches its own work. Apiary does not watch GitLab
  for a trigger.
- **Playbooks are turned on per GitLab project.** In paratoo they apply; in other repos they don't.
  A project covers all of its worktrees.
- **Fill-ins are asked each time.** The form opens with the last values filled in.
- **Only Apiary's sessions get playbooks.** A `claude` started outside Apiary sees nothing.
- **Approach A: an MCP tool the session calls.** The rejected options are listed in section 6.

---

## 1. Playbooks and their editor

### 1.1 What a playbook is

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Minted by main when the playbook is created. Never shown. |
| `name` | string, 1–60 chars | Unique, case-insensitive. The agent uses this name in calls. |
| `when` | string, 1–200 chars | Free text describing the moment, e.g. "After I add human reviewers to the MR". The agent matches against it. |
| `text` | string, 1–8,000 chars | The instructions, word for word, with `{{fill-ins}}`. |
| `mode` | `'follow'` \| `'ask'` | **Follow it and say so**, or **Ask me first**. |
| `projects` | string[] | GitLab project paths (`group/sub/repo`), from the repos Apiary knows. |
| `enabled` | boolean | Off means no session sees it. |
| `fillIns` | `Record<string, string>` | The last value given for each fill-in. Main writes it, never the editor. |
| `updatedAt` | ISO string | Lets a session tell that the playbook was edited after it started following it. |

Fill-in syntax: `{{name}}` or `{{name: default}}`. A name is `[a-z0-9_-]+`, with at most 10
different names per playbook. `{{name: default}}` gives a default that applies until a value is
remembered. Any other `{{` that is not closed is an editor error.

### 1.2 Storage

- `playbooks.json` in userData, a `JsonStore` (`main/fs/jsonStore.ts`). Add it to the list in
  `tests/unit/architecture/persistedStores.test.ts` and to `docs/environment.md`.
- New folder `main/playbooks/`: `playbookStore.ts`, the pure `fillIns.ts` (parse, check, fill) in
  `shared/playbooks/`, and `playbookService.ts`, built in a `main/app/playbooksContainer.ts`. Add
  the folder's row to the root `CLAUDE.md` map, which `subsystemDocsMapped` enforces.
- A remote window edits the work machine's playbooks. The IPC calls are scoped `remote` in
  `main/remote/scopes.ts`, because playbooks belong to the machine whose sessions use them.

### 1.3 Settings → Playbooks

- The section has a list of playbooks. Each row shows name, mode, its projects as chips, an on/off
  switch, and "Followed in N sessions, last <time>" (section 3.4).
- The editor has fields for name, when, mode (two radio cards) and projects (a picker over known
  GitLab projects, with typed paths allowed). The text field highlights `{{fill-ins}}`. Errors
  show inline and Save stays disabled until they are fixed.
- Row actions: **Duplicate** and **Delete** (Delete asks to confirm). **Copy from…** starts a new
  playbook from an existing one's text.
- Edits save through the settings dialog's Save, like every other section. They do not save on
  their own.

### 1.4 The maintainer's three, as playbooks (acceptance examples)

1. **Ready for an MR.** When: "When the work is done and ready for a merge request". Mode: follow.
   Text: the maintainer's first prompt.
2. **Review my MR.** When: "Right after creating an MR". Mode: follow. Text: the maintainer's second prompt,
   with `nuwan-runner` replaced by `{{runner: nuwan-runner}}`.
3. **Watch for human review.** When: "After I add human reviewers to the MR". Mode: ask. Text: the
   third prompt.

Apiary does not ship these. They are the fixtures for the tests (section 5) and the screenshots.

---

## 2. Getting playbooks to a session

### 2.1 What a session is given

Apiary starts or resumes a session in a terminal, a chat or from Regent, under any account. When
that session's project has at least one enabled playbook, Apiary adds three flags to the `claude`
command:

- `--mcp-config <json>` naming Apiary's local MCP server (server `apiary`, URL
  `http://127.0.0.1:<port>/mcp`, `Authorization: Bearer <token>`). The token belongs to this one
  session.
- `--allowedTools mcp__apiary__playbooks,mcp__apiary__playbook,mcp__apiary__following`, so the
  tools never prompt for permission.
- `--append-system-prompt` with one line: "This user keeps playbooks: ways they want certain work
  done. Call `playbooks` to see them; when your work reaches the moment a playbook's `when`
  describes, call `following` before doing it."

The project is found from the session's `cwd`: the git remote `origin` is parsed to a GitLab
project path. The GitLab helpers that already exist do this parsing. A folder with no remote gets
no playbooks and no flags.

The flags go in `flags`, never `positional` (the `LoginShellCommand` rule). The flags are built in
one place, `playbookLaunch(sessionCwd)`, which every launch path calls: terminal start/resume,
`chat/startMode.ts`, and the driving/Regent starts. An architecture test fails if a `claude`
launch site does not call it, in the same way `claudeStartsWithAccount.test.ts` checks accounts.

### 2.2 The server

- This is the residents' hand-written MCP server (`src/main/residents/mcp/server.ts`,
  [ADR-0021](../../adr/0021-resident-agents-get-tools-over-a-token-scoped-local-mcp-server.md)). It gains a second
  kind of token. A **session token** sees only the three playbook tools, scoped to one project.
- Today the server starts with the first resident. It must now also start with the first session
  that gets playbooks. It stops only when neither a resident nor such a session runs.
- A session token is revoked when that session's process exits.
- **The modern protocol.** Claude Code 2.1.341 opens with `server/discover` (protocol
  `2026-07-28`), and elicitation needs the `input_required` result. The server adds:
  - `server/discover`;
  - an `input_required` result with `inputRequests` and `requestState`;
  - a retried `tools/call` that carries `inputResponses` and `requestState`.

  `requestState` is HMAC-signed with a key that lives as long as the server, and it names the
  token, the playbook id and the playbook's `updatedAt`. A state that is forged, from another
  token, or stale is refused.
- `initialize` with `2025-06-18` keeps working for the residents.

### 2.3 Tools

| Tool | Arguments | Returns |
| --- | --- | --- |
| `playbooks` | none | Each enabled playbook for this session's project: `name`, `when`, `mode`. Read live on every call, so an edit applies straight away. |
| `playbook` | `name` | The playbook's `text` (unfilled), its fill-ins with their last values, and its `mode`. For looking only; it does not start the playbook. |
| `following` | `name` | Elicitation (2.4). On accept: the filled text and "Follow these instructions now." On decline: "The user declined; do not follow it." |

An unknown, disabled or removed name returns a tool error naming the playbooks that do exist.

### 2.4 The form (elicitation)

The first `following` call returns `input_required` with one `elicitation/create` request,
`mode: "form"`:

- **message:** for "ask" mode, "Start the playbook "<name>" now?"; for "follow" mode, "Following
  "<name>": check the details."
- **requestedSchema:** one string property per fill-in, with `default` set to the last value, or
  the `{{name: default}}` default, or empty. A playbook with no fill-ins in "follow" mode skips the
  form and returns the text at once. In "ask" mode it always asks.

Where the form appears:

| Where | How | Seen in the spike |
| --- | --- | --- |
| Terminal (TUI) | Claude Code draws "MCP server 'apiary' requests your input" with the fields pre-filled, plus Accept and Decline. | yes |
| Chat (stream-json) | Claude sends `control_request` `{subtype:"elicitation", mcp_server_name, message, mode:"form", requested_schema, property_order}`. Apiary shows a card and answers with `control_response` `{action, content}`. | yes |
| Headless `claude -p` | Claude answers `cancel` by itself. | yes |

- **The chat card is new work.** `permissionRequestOf` in `src/main/chat/protocol.ts` handles only
  `can_use_tool`. Add `elicitationRequestOf` beside it, a `ChatState` field for the pending form,
  and a renderer card in `features/chat/`. The card has the message, one text field per property
  in `property_order` with its default, and Accept / Decline. Escape means Decline.
- **Headless.** A `cancel` from a client that never declared elicitation (`clientCapabilities` has
  no `elicitation`), or from `-p`, is treated as accept with the last values. The "Following" row
  then says "no one was asked" (3.1). A `decline` from a person is always a decline.
- On accept, main stores the values as the playbook's `fillIns`. These are the defaults for every
  later form, in any session.

### 2.5 A session that started before its project's first playbook

Its `claude` has no server. Apiary cannot add one to a running process. The Playbooks chip (3.3) on
that session reads "Playbooks apply after a restart". Its next resume gets the flags.

### 2.6 Later: skills over MCP

If Claude Code starts offering MCP skills to Pro accounts, playbooks could also be served as skills. Not built now; see section 6.

---

## 3. Showing what is followed

### 3.1 The "Following" row

- A `following` tool call and its result become one timeline row:
  `▸ Following <name> · runner: nuwan-runner · 14:02 · Show text`.
  - The fill-ins are shown inline, up to 3, each truncated. "Show text" expands the filled text
    the agent received.
  - A decline reads `Not started <name> (declined)`. Headless adds `· no one was asked`.
- The row is read from the session file (`tool_use` name `mcp__apiary__following` with its
  `tool_result`). So it shows in both the transcript and the chat. It stays visible when tool calls
  are hidden, like the background-task rows.
- **Edited since.** If the playbook's current `updatedAt` is later than the one in the result, the
  row adds "edited since it started" and a **Send the new version** button. The button sends the
  session a message: "The playbook "<name>" changed; follow this version instead:" followed by the
  newly filled text, through the existing send path (terminal paste or chat send).

### 3.2 Where the result carries what the row needs

The `following` result text starts with a single machine-readable line:
`[apiary-playbook id=<id> updated=<iso> outcome=accepted|declined|unasked]`. The visible
instructions follow it. The reader parses only that line. This means a session file alone is
enough to draw the row, including on a remote window.

### 3.3 The Playbooks chip

- It sits next to the model button in a session that has playbooks. It shows "Playbooks" and the
  count.
- Its menu has:
  - one row per playbook, with the one being followed marked;
  - **Pause in this session**: `playbooks` returns none and `following` refuses with "paused by
    the user" until it is resumed, live, without a restart;
  - **Start one now…**: pick a playbook, and Apiary sends "Follow the playbook "<name>": call
    `following`." to the session.
- In a session with a stale launch it reads "Playbooks apply after a restart" (2.5).

### 3.4 In Settings

Each playbook row shows "Followed in N sessions, last <time>", and the count links to those
sessions. The data comes from a small index main keeps as `following` calls happen. It holds
session ids and times only, and lives in `playbooks.json` next to the playbook.

Out of scope: reporting to Slack, and a history view across sessions.

---

## 4. Edges

- **No remote, or not a GitLab remote:** no playbooks, no flags, no chip.
- **Removed or switched off while a session uses it:** `following` returns "no longer exists" /
  "switched off", and the row of an earlier follow adds "removed since".
- **Editor checks:** name unique and 1–60 chars; `when` 1–200; text 1–8,000; fill-in names
  `[a-z0-9_-]+`; at most 10; no unclosed `{{`. The same `shared/playbooks/fillIns.ts` runs in main
  on save, so the renderer's check is not the only one.
- **Security:**
  - the server listens on 127.0.0.1 only, and the `Host` check stays;
  - a session token sees one project's playbooks and nothing of the residents' tools;
  - the token is revoked when the process exits;
  - `requestState` is HMAC-verified;
  - the token is never logged, and never written to the session file (it travels in the
    `--mcp-config` header, not the prompt).
- **Remote:** a remote window's sessions run on the work machine, so they get that machine's
  server. The chat card answers over the existing chat channel.
- **Privacy:** nothing new leaves the machine. The text goes to the same Claude the session
  already talks to. No `PrivacyGate` feature is needed.
- **Diagnostic log:** it logs playbook ids and outcomes, never text or fill-in values
  (`src/main/log/CLAUDE.md`).

---

## 5. Testing

| Layer | What |
| --- | --- |
| Unit | `fillIns` parse/check/fill (defaults, last values, unclosed, more than 10); `requestState` sign/verify (forged, other token, stale); the result header line; reading the "Following" row from JSONL (accepted, declined, unasked, edited since, removed). |
| Integration | The MCP server over real HTTP: `server/discover`, `tools/list` for a session token, `following` → `input_required` → retry with `inputResponses` → filled text, and a refusal on a residents token. `playbookLaunch` flags for a repo with a GitLab remote, none without one; the token is revoked on exit. |
| Architecture | Every `claude` launch site calls `playbookLaunch`; `playbooks.json` is in `persistedStores`. |
| Contract | Clauses for the playbook IPC calls (list, save, delete) and for the chat's elicitation answer, on the fake and on real main. |
| Component + UI scenarios | The Settings list and editor (errors, the fill-in highlight), the chat elicitation card, the "Following" row in each state, the chip menu and its stale-launch text. |
| e2e | One spec: the stand-in claude (`tests/fixtures/fake-claude-chat.mjs`) sends an elicitation `control_request`, the card is answered, and the "Following" row appears. This fits the e2e budget by merging into the existing chat spec. |
| claude-compat (live, Haiku) | Two new cases. The TUI draws the form and Enter accepts it round-trip. The chat receives `control_request` elicitation and the accept reaches the tool. These guard the protocol Claude Code could change under us, as 2.1.341 did. |

---

## 6. Rejected alternatives, and the evidence

- **Put the playbooks in the system prompt.** This was simplest. It was rejected because every
  session would pay for every playbook's text, an edit would not reach a running session, and
  nothing would show when the agent decided to follow one.
- **Serve them as MCP skills.** In the spike (Claude Code 2.1.341, this Mac's Pro account), the
  client sent `server/discover` with `clientCapabilities`
  `{roots, elicitation:{form,url}, extensions:{"io.modelcontextprotocol/tasks"}}`. It declared no
  skills and never called `skills/list`, even with `disableDirectMcpSkills: false`. The binary
  gates MCP skills behind an organization policy, Team or Enterprise managed settings, and a flag.
  Tools plus elicitation work today, on every plan.
- **Apiary watches GitLab and triggers the playbook.** The maintainer chose to have the agent
  notice. Apiary watching would need a trigger language and would act without a session's context.
- **Skills or markdown in the repo.** The maintainer ruled this out: playbooks are personal, change
  often, and must not appear in the code.

Spike record:

- elicitation in the TUI was drawn and accepted;
- `-p` auto-cancelled;
- stream-json sent `control_request` subtype `elicitation`, and `control_response`
  `{action:"accept", content}` reached the tool's retried `tools/call` as `inputResponses`.

## 7. Open items for the plan

- Where in `features/chat/` the elicitation card sits relative to the permission card. Recommended:
  the same slot, since both block the turn.
- The chip's placement next to the model button in narrow panes; the UI audit decides.
