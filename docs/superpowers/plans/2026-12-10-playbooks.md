# Playbooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build playbooks: saved ways of working that Apiary's Claude sessions follow over a local MCP server, with a fill-in form and a visible "Following" row.

**Architecture:**

- Playbooks live in `playbooks.json`, a `JsonStore`, and are edited in Settings → Playbooks.
- A session whose git `origin` is a GitLab project with enabled playbooks is launched with a
  `--mcp-config` file. That file points at a playbooks MCP server on 127.0.0.1 and carries a token
  for that one session.
- The server speaks the 2026-07-28 protocol (`server/discover`, `input_required` elicitation).
- The chat answers Claude's elicitation `control_request` with a new card. The timeline reads the
  `following` tool result as a row.

**Tech Stack:** Electron 45, React 19, strict TS, Vitest (unit, integration, browser component), Playwright e2e.

Spec: [`docs/superpowers/specs/2026-12-10-playbooks-design.md`](../specs/2026-12-10-playbooks-design.md).

## Global Constraints

- One shipped version: **1.107.0**. Work happens on the branch `playbooks` and is squashed into one
  commit on `main`, `feat(playbooks): 1.107.0 — …`, with one `CHANGELOG.md` section. Task commits on
  the branch are WIP commits: no version bump, conventional subject, no AI attribution.
- No push, tag or release.
- File ≤ 400 code lines, function ≤ 120; one import line per module; `vi.waitFor`, never sleeps.
- No baseline or allowlist grows.
- Every userData JSON file is a `JsonStore` listed in `tests/unit/architecture/persistedStores.test.ts`.
- User text never reaches a shell. The flags added to `claude` are fixed text plus a `shellQuote`d
  path Apiary made.
- The token is never on the command line, in the log or in the session file. It lives in a 0600
  file under userData, as the residents' `mcp.json` does.
- The diagnostic log gets playbook ids and outcomes only, never text or fill-in values.
- Limits: name 1–60 (unique, case-insensitive), `when` 1–200, text 1–8,000, fill-in names
  `[a-z0-9_-]+`, at most 10 distinct fill-ins, no unclosed `{{`.
- Copy, word for word:
  - mode labels: "Follow it and say so", "Ask me first";
  - stale-launch note: "Playbooks apply after a restart";
  - declined row: "Not started <name> (declined)";
  - headless suffix: "· no one was asked";
  - edited note: "edited since it started", with the button "Send the new version";
  - chip menu: "Pause in this session", "Start one now…".
- The appended system prompt, word for word: `This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook's "when" describes, call following before doing it.`

**Deviation from spec 2.2, decided here:** the playbooks server is its **own instance** of a shared
transport (`src/main/mcp/httpServer.ts`), extracted from the residents' server, rather than a second
token kind inside `ResidentService`'s server. Reasons:

- each starts and stops on its own;
- a session token can never reach a resident tool by construction;
- the residents' code is not entangled.

ADR-0021 still holds (hand-written, HTTP, token-scoped). A new ADR-0026 records the playbooks part.

---

## File structure

| File | Responsibility |
| --- | --- |
| `src/shared/playbooks/types.ts` | `Playbook`, `PlaybookDraft`, `PlaybookMode`, `PlaybookFollow` |
| `src/shared/playbooks/fillIns.ts` | `parseFillIns`, `checkPlaybook`, `fillText` (pure) |
| `src/shared/playbooks/followingHeader.ts` | `followingHeader`, `parseFollowingHeader`, `FOLLOWING_TOOL` (pure) |
| `src/main/playbooks/playbookStore.ts` | `playbooks.json` JsonStore: playbooks + follow index |
| `src/main/playbooks/playbookService.ts` | list/save/delete, `forProject`, `rememberFillIns`, `noteFollow`, per-session pause, `onChange` |
| `src/main/playbooks/playbookTools.ts` | the three MCP tools and the elicitation logic |
| `src/main/playbooks/requestState.ts` | HMAC sign/verify of `requestState` |
| `src/main/playbooks/playbookLaunch.ts` | project of a cwd, token + 0600 config file, flags, revoke on exit |
| `src/main/playbooks/CLAUDE.md` | the folder's rules (short) |
| `src/main/mcp/httpServer.ts` | transport shared by residents and playbooks: HTTP, Host check, tokens, body cap, JSON-RPC, `initialize` + `server/discover` |
| `src/main/app/playbooksContainer.ts` | builds store, service, server, launch |
| `src/main/ipc/handlers/playbooks.ts` | `playbooksList`, `playbooksSave`, `playbooksDelete`, `playbooksSessionInfo`, `playbooksSetPaused`, `playbooksFollowNow` |
| `src/main/chat/protocol.ts` (+ `chatSession.ts`) | `elicitationRequestOf`, `elicitationReply`, `ChatState.elicitations` |
| `src/renderer/state/playbooksStore.ts` | `createIpcStore` over `playbooksList` / `playbooksChanged` |
| `src/renderer/features/settings/sections/PlaybooksSection.tsx` (+ `PlaybookEditor.tsx`) | the list and the editor |
| `src/renderer/features/chat/ElicitationCard.tsx` | the chat form card |
| `src/renderer/features/chat/FollowingRow.tsx` | the timeline row |
| `src/renderer/features/transcript/PlaybooksChip.tsx` | the chip beside the model button |

---

### Task 1: Shared model and pure helpers (lead does this)

**Files:**

- Create: `src/shared/playbooks/types.ts`, `src/shared/playbooks/fillIns.ts`, `src/shared/playbooks/followingHeader.ts`
- Test: `tests/unit/playbooks/fillIns.test.ts`, `tests/unit/playbooks/followingHeader.test.ts`

**Interfaces (produced, used by every later task):**

```ts
// types.ts
export type PlaybookMode = 'follow' | 'ask'
export interface Playbook {
  id: string; name: string; when: string; text: string; mode: PlaybookMode
  projects: string[]; enabled: boolean; fillIns: Record<string, string>; updatedAt: string
}
/** What the editor sends: no fillIns (main owns them), id null for a new one. */
export type PlaybookDraft = Omit<Playbook, 'id' | 'fillIns' | 'updatedAt'> & { id: string | null }
export interface PlaybookFollow { sessionId: string; at: string }
export interface PlaybookListItem extends Playbook { follows: { count: number; last: string | null; sessionIds: string[] } }

// fillIns.ts
export interface FillIn { name: string; default: string | null }
export function parseFillIns(text: string): FillIn[]                // distinct, in first-seen order
export function checkPlaybook(d: PlaybookDraft, others: readonly Playbook[]): string[] // error sentences, [] when valid
export function fillText(text: string, values: Record<string, string>): string
export function formDefaults(p: Pick<Playbook, 'text' | 'fillIns'>): Record<string, string> // last value ?? default ?? ''
export const PLAYBOOK_LIMITS = { name: 60, when: 200, text: 8000, fillIns: 10 } as const

// followingHeader.ts
export const FOLLOWING_TOOL = 'mcp__apiary-playbooks__following'
export type FollowOutcome = 'accepted' | 'declined' | 'unasked' | 'paused' | 'missing'
export interface FollowingHeader { id: string; name: string; updated: string; outcome: FollowOutcome; values: Record<string, string> }
export function followingHeader(h: FollowingHeader): string  // one line: [apiary-playbook {...json}]
export function parseFollowingHeader(resultText: string): FollowingHeader | null
```

Notes:

- `fillText` replaces every `{{name}}` and `{{name: default}}` with `values[name]`, falling back to
  the default and then to `''`.
- The header line is `[apiary-playbook` + `JSON.stringify(h)` + `]` followed by a newline.
  `parseFollowingHeader` reads only the first line and validates every field. It returns null for
  anything else.
- `name` is included so a row can draw without the store.
- The values are shown in the row. They are the user's own and live in their own session file, so
  this is not a privacy change.

- [ ] Write the failing tests:
  - parse: duplicates, defaults, `{{ name }}` spacing;
  - check: each limit, unique name ignoring case, unclosed `{{`, bad fill-in name, 11 fill-ins;
  - fill: all three fallbacks;
  - header: round trip, a forged/partial line returns null, a non-first line is ignored.
- [ ] Run `npm test -- tests/unit/playbooks` and see it fail.
- [ ] Implement.
- [ ] Run again and see it pass; `npm run typecheck`.
- [ ] Commit `feat(playbooks): shared model, fill-ins and the following header (WIP)`.

---

### Task 2: Store, service and IPC

**Files:**

- Create: `src/main/playbooks/playbookStore.ts`, `src/main/playbooks/playbookService.ts`,
  `src/main/app/playbooksContainer.ts`, `src/main/ipc/handlers/playbooks.ts`,
  `src/main/playbooks/CLAUDE.md`
- Modify:
  - `src/shared/ipc/contract.ts`; `src/main/app/container.ts` (call `createPlaybooks`);
  - `src/main/index.ts` and the test harnesses (the registrar deps are required);
  - `src/main/remote/scopes.ts` (all `remote`);
  - `tests/component/fake/` (a `playbooks.ts` fake area) and `fakeApiary.ts`;
  - `tests/unit/architecture/persistedStores.test.ts`;
  - `.dependency-cruiser.cjs` `MAIN_EDGES` (`playbooks` → `fs`, `log`, `util`, `git`, `plugins`);
  - `docs/environment.md` (the file);
  - root `CLAUDE.md` map row "Playbooks".
- Test:
  - `tests/unit/playbooks/playbookService.test.ts`;
  - `tests/contract/clauses/playbooks.ts`, registered beside the others;
  - `src/renderer/state/playbooksStore.ts`, with `tests/component/playbooksStore.test.tsx` only if
    the generator makes one.

**Interfaces (produced):**

```ts
export class PlaybookService {
  list(): PlaybookListItem[]
  save(d: PlaybookDraft): Playbook            // throws Error(checkPlaybook(...).join(' ')) when invalid; mints id; sets updatedAt
  remove(id: string): void
  forProject(project: string): Playbook[]     // enabled only, project path compared case-insensitively
  byName(project: string, name: string): Playbook | null
  rememberFillIns(id: string, values: Record<string, string>): void   // only names the text has
  noteFollow(id: string, sessionId: string, at: string): void          // keeps the last 200 per playbook
  isPaused(sessionId: string): boolean
  setPaused(sessionId: string, paused: boolean): void                  // memory only
  onChange(fn: () => void): () => void
}
```

- `playbooks.json` holds `{ version: 1, playbooks: Playbook[], follows: Record<string, PlaybookFollow[]> }`.
- IPC:
  - `playbooksList(): PlaybookListItem[]`;
  - `playbooksSave(d): PlaybookListItem[]`;
  - `playbooksDelete(id): PlaybookListItem[]`;
  - event `playbooksChanged` (no payload);
  - `playbooksSetPaused(sessionId, paused)`.
- Use `npm run new -- ipc <name>` for each call, then fill the guard, the handler (validate,
  delegate), the fake (it emits `playbooksChanged` after save/delete, as main does) and the clause.
- The contract clause:
  - save a valid draft → it is listed with a minted id;
  - save an invalid one → rejects;
  - delete → gone;
  - `playbooksChanged` is heard after each.
- A renderer `state/playbooksStore.ts` (`npm run new -- store playbooks --fetch playbooksList --event onPlaybooksChanged`)
  plus commands `savePlaybook`, `deletePlaybook`.

- [ ] Failing service tests:
  - save mints an id and stamps `updatedAt`;
  - rename keeps the id;
  - a duplicate name is refused;
  - `forProject` skips disabled ones and ignores case;
  - `rememberFillIns` drops unknown names;
  - `noteFollow` caps at 200;
  - pause is per session;
  - the store survives a reload (temp dir).
- [ ] Implement; generator stubs; fill them in.
- [ ] `npm test -- tests/unit/playbooks`, `npm run test:integration -- tests/integration/contract.test.ts`,
  `npm run test:component -- tests/component/contract.test.tsx`, `npm run typecheck && npm run lint`.
- [ ] Commit (WIP).

---

### Task 3: Shared MCP transport, the 2026-07-28 protocol and the playbook tools

**Files:**

- Create: `src/main/mcp/httpServer.ts`, `src/main/playbooks/requestState.ts`, `src/main/playbooks/playbookTools.ts`
- Modify: `src/main/residents/mcp/server.ts` (becomes a thin user of `httpServer.ts`; behaviour
  unchanged), `.dependency-cruiser.cjs` (`mcp` folder; `residents` and `playbooks` may import it)
- Test:
  - `tests/integration/playbooks/playbookServer.test.ts` (real HTTP);
  - `tests/unit/playbooks/requestState.test.ts`;
  - the existing residents server tests must pass unchanged.

**Interfaces:**

```ts
// mcp/httpServer.ts
export interface McpCall { method: string; params: Record<string, unknown>; caller: string }
export interface McpHttpDeps {
  serverName: string; version: string
  /** tools/list for this caller, or null for an unknown caller (401). */
  toolsOf(caller: string): { name: string; description: string; inputSchema: Record<string, unknown> }[] | null
  /** tools/call: the whole `result` object (content/isError, or an input_required result). */
  callTool(call: McpCall): Promise<Record<string, unknown>>
}
export class McpHttpServer {
  start(): Promise<string>; url(): string; stop(): Promise<void>
  issueToken(caller: string): string; revokeToken(caller: string): void; callers(): number
}
```

- `initialize` keeps echoing the client's version (default `2025-06-18`). Claude Code 2.1.341 sends
  it this shape:

  ```text
  server/discover → { resultType:'complete', supportedVersions:['2026-07-28','2025-06-18'],
    capabilities:{ tools:{} }, _meta:{ 'io.modelcontextprotocol/serverInfo': { name, version } } }
  ```

- **Playbook tools** (`playbookTools.ts`, caller = a session token id that maps to `{ sessionId, project }`):
  - `playbooks` lists `name`, `when`, `mode` for `forProject(project)`. Paused → "Playbooks are
    paused in this session by the user."
  - `playbook {name}` returns the text, `formDefaults`, and the mode.
  - `following {name}` works as follows:
    1. Unknown, disabled or removed → `isError` text listing the names that exist; header outcome
       `missing`.
    2. Paused → header outcome `paused`, plus "paused by the user; do not follow it."
    3. If `params.inputResponses` is present, `requestState` must verify for this caller, this id and
       this `updatedAt`, or the call gets `isError` "This form is out of date; call following again."
       - `form.action === 'accept'` → values = `content` (strings only, known names only) →
         `rememberFillIns` → header `accepted` + "Follow these instructions now:\n\n" + `fillText`.
       - `decline` → header `declined` + "The user declined; do not follow it."
       - `cancel` → treated as unasked (last values).
    4. Otherwise, if the client declared elicitation in
       `params._meta['io.modelcontextprotocol/clientCapabilities'].elicitation` and the playbook has
       fill-ins or its mode is `ask`, return:

       ```text
       { resultType:'input_required',
         inputRequests:{ form:{ method:'elicitation/create', params:{ mode:'form', message, requestedSchema } } },
         requestState }
       ```

       - `message` is `Start the playbook "<name>" now?` (ask) or `Following "<name>": check the details.` (follow).
       - `requestedSchema` is `{ type:'object', properties:{ <fill>:{ type:'string', title:<fill>, default } }, required:[] }`.
    5. Otherwise → header `unasked` (or `accepted` for a follow-mode playbook with no fill-ins) plus
       the filled text with the last values.
  - Every outcome but `missing` calls `noteFollow` and logs `{ playbook: id, outcome }`.
- `requestState` is `base64url(json{caller,id,updated,exp}) + '.' + hmacSha256(key, thatPart)`, with
  the key `randomBytes(32)` per server and `exp` 10 minutes ahead. Verify with `timingSafeEqual`.

- [ ] Failing integration tests over real HTTP:
  - `server/discover` shape;
  - `tools/list` shows exactly the three tools;
  - a resident tool name → unknown;
  - `following` with elicitation declared → `input_required`, then a retry with
    `inputResponses.form` accept → filled text, values remembered;
  - decline;
  - no elicitation declared → `unasked`, last values;
  - forged and stale `requestState` refused;
  - a wrong `Host` → 403;
  - a revoked token → 401.
- [ ] Extract `httpServer.ts`; residents' tests stay green.
- [ ] Implement the tools; tests pass; typecheck + lint.
- [ ] Commit (WIP).

---

### Task 4: Launching sessions with playbooks

**Files:**

- Create: `src/main/playbooks/playbookLaunch.ts`
- Modify:
  - `src/main/pty/resumeCommand.ts`: all three builders take `extra?: { mcpConfigPath: string }`,
    which appends
    `--mcp-config <shellQuote(path)> --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following --append-system-prompt <shellQuote(PLAYBOOK_PROMPT)>`;
  - `src/main/terminals/terminalService.ts`: every claude spawn except `login`;
  - `src/main/chat/chatManager.ts` (`start`) and `src/main/chat/chatService.ts`;
  - `src/main/pty/ptyManager.ts` only if an exit hook is missing;
  - `src/main/app/playbooksContainer.ts` and `src/main/app/container.ts` wiring.
- Test: `tests/unit/playbooks/playbookLaunch.test.ts`, `tests/unit/resumeCommand.test.ts` (extend),
  `tests/unit/architecture/claudeStartsWithPlaybooks.test.ts`, `tests/integration/playbooks/launchFlags.test.ts`.

**Interfaces:**

```ts
export interface PlaybookLaunch {
  /** Called before a claude starts in `cwd` for `sessionKey` (session id or new: pty id). Null when no playbooks apply. */
  prepare(cwd: string, sessionKey: string): Promise<{ mcpConfigPath: string } | null>
  /** Called when that process exits: revokes the token, deletes the file, stops the server when none is left. */
  release(sessionKey: string): void
  /** For the chip: whether the running process got playbooks, and the project's playbooks. */
  info(sessionKey: string, cwd: string | null): Promise<{ launchedWith: boolean; project: string | null; playbooks: { name: string; mode: PlaybookMode }[] }>
}
```

- **Project of a cwd:** `originUrl(cwd)` (`main/plugins/remote.ts`) → `parseRepoWebLocation` →
  forge `gitlab` → path = `webUrl` without `https://host/`. Cache the answer per cwd for 60 s.
  Anything else → null.
- **Config file:** `userData/playbooks/sessions/<random>.json`, mode 0600, folder 0700:
  `{ mcpServers: { 'apiary-playbooks': { type: 'http', url, headers: { Authorization: 'Bearer <token>' } } } }`.
  The folder is emptied at startup. A crash leaves stale files with revoked tokens.
- Wiring: `TerminalService.resume`/`respawn`/fork/`startNewSession` become async where needed and
  call `prepare`. `startNewSession`'s callers already await a promise; check with `tsc`.
  `pty.onExit(id)` → `release`. `ChatService.start` calls `prepare` before `chats.start` and passes
  `extra` through `ChatLaunch.opts`; the chat's exit → `release`. A session moving from a `new:` pty
  id to its session id keeps the same entry: key by pty id, and look up by session id through the
  existing `ptyOverrides` mapping or a `rekey(from, to)` method.
- The architecture test fails if a file outside `pty/resumeCommand.ts` calls a `build*Command`
  without also calling `prepare` in the same function. `login` is listed as the one reasoned
  exception in its allow file.
- The pause and the chip's IPC (`playbooksSessionInfo(sessionId)` → `info`) come from here.

- [ ] Failing tests:
  - builder output with and without `extra`, and the path quoted;
  - `prepare` returns null for no remote, a GitHub remote, or a GitLab project with no enabled
    playbooks; otherwise a 0600 file whose token the server accepts;
  - `release` revokes it (401 after);
  - the architecture test fails on a fixture that forgets `prepare`.
- [ ] Implement and wire; `npm test`, `npm run test:integration -- tests/integration/playbooks`, typecheck + lint.
- [ ] Commit (WIP).

---

### Task 5: Chat elicitation card

**Files:**

- Modify:
  - `src/main/chat/protocol.ts`: add `elicitationRequestOf(event)` → `{ requestId, serverName, message, fields: { name, title, default }[] } | null` and `elicitationReply(requestId, action, content)`;
  - `src/main/chat/chatSession.ts`: pending list, `answerElicitation`, cleared by
    `control_cancel_request` and on exit;
  - `src/shared/domain/chat.ts` (`ChatState.elicitations: ChatElicitation[]`, `ChatElicitationAnswer`);
  - `src/shared/ipc/contract.ts` (`chatElicitationAnswer(sessionId, requestId, answer)`);
  - the handler; `tests/component/fake/chat.ts`;
  - `tests/fixtures/fake-claude-chat.mjs`: on a user message `elicit me`, send the elicitation
    `control_request`, then echo the answer as assistant text `ELICITED <json>`.
- Create: `src/renderer/features/chat/ElicitationCard.tsx`, shown in the same slot as `PermissionCard`.
- Test:
  - `tests/unit/chatElicitation.test.ts`: parse the real 2.1.341 line from the spike;
    `property_order` is respected; reply shape;
  - `tests/component/chatElicitation.test.tsx`: fields pre-filled, Accept sends the edited values,
    Decline, Escape = Decline;
  - `tests/component/ui/chatElicitation.ui.test.tsx`;
  - a contract clause;
  - the e2e case merged into `tests/e2e/transcriptChat.spec.ts`, so the budget does not grow.

The real request, as recorded in the spike:
`{"type":"control_request","request_id":"<id>","request":{"subtype":"elicitation","mcp_server_name":"apiary","message":"…","mode":"form","requested_schema":{"type":"object","properties":{"runner":{"type":"string","default":"nuwan-runner"}},"required":["runner"]},"property_order":["runner"]}}`.

The reply: `{"type":"control_response","response":{"subtype":"success","request_id":"<id>","response":{"action":"accept","content":{"runner":"x"}}}}`.

- [ ] Failing tests, then implement, then `npm test -- tests/unit/chatElicitation.test.ts`,
  `npm run test:component -- tests/component/chatElicitation.test.tsx tests/component/ui/chatElicitation.ui.test.tsx`;
  look at the screenshots (`npm run ui:review`); typecheck + lint.
- [ ] Commit (WIP).

---

### Task 6: Settings → Playbooks

**Files:**

- Create: `src/renderer/features/settings/sections/PlaybooksSection.tsx`, `PlaybookEditor.tsx`, CSS in the settings stylesheet
- Modify: the settings dialog's section list
- Test: `tests/component/playbooksSettings.test.tsx`, `tests/component/ui/playbooksSettings.ui.test.tsx`

Behaviour:

- A list row shows name, mode label, project chips, an on/off switch (instant save through
  `savePlaybook`), and "Followed in N sessions, last <relative time>", which opens a small list of
  those sessions.
- Row actions: Duplicate ("<name> copy"), Delete with a confirm, and "Copy from…" in the
  new-playbook flow.
- The editor:
  - name, when, mode (two radio cards with the copy above), projects;
  - the projects field is a combobox of GitLab projects from the sessions Apiary knows (derive from
    the existing repo locations the renderer has), and free text is accepted;
  - text is a textarea with a highlight layer behind it marking `{{…}}`;
  - errors come from `checkPlaybook` shown inline, and Save is disabled while there are any;
  - edits save on the editor's own Save, which calls `savePlaybook`. Playbooks are not part of the
    settings draft.
- UI scenarios: empty state, a list with the maintainer's three, the editor with an error, the
  editor with fill-ins highlighted.

- [ ] Failing component tests (create, edit, the inline error blocks Save, toggle, delete with
  confirm, duplicate), then implement, then the UI scenarios, then look at the screenshots, then
  typecheck + lint. Commit (WIP).

---

### Task 7: The Following row, the chip and the follow count

**Files:**

- Modify:
  - `src/shared/chatTimeline.ts`: a new `ChatItem` kind
    `{ kind:'following'; key; header: FollowingHeader; timestampMs }`, made from a `tool` whose
    name is `FOLLOWING_TOOL` and whose result header parses;
  - `withoutToolCalls`: keep a following call (like a question) so the row survives hidden tool calls;
  - the transcript view's renderer for that kind as well.
- Create: `src/renderer/features/chat/FollowingRow.tsx`, `src/renderer/features/transcript/PlaybooksChip.tsx`
- Modify: `Composer.tsx` (the chip beside `ModelPicker`)
- Test: `tests/unit/followingItems.test.ts`, `tests/component/followingRow.test.tsx`,
  `tests/component/playbooksChip.test.tsx`, `tests/component/ui/following.ui.test.tsx`

Behaviour:

- The row reads `▸ Following <name> · <k>: <v> (max 3, each ≤ 24 chars) · <time> · Show text`.
  - "Show text" expands the text after the header.
  - declined → "Not started <name> (declined)";
  - unasked → append "· no one was asked";
  - paused → "Not started <name> (paused)".
  - If the playbook in `playbooksStore` has a later `updatedAt` → "edited since it started" plus
    "Send the new version". The button sends `The playbook "<name>" changed; follow this version instead:\n\n<fillText(text, header.values)>`
    through the existing send command (chat or terminal).
  - A playbook that is gone → "removed since".
- The chip shows only when `playbooksSessionInfo` says the project has playbooks.
  - It reads "Playbooks N", or "Playbooks apply after a restart" when `launchedWith` is false while
    the session runs.
  - Its menu lists the playbooks with the one last followed marked, then "Pause in this session"
    (a checkbox, `playbooksSetPaused`), then "Start one now…" (a submenu of names). That sends
    `Follow the playbook "<name>": call following.`

- [ ] Failing tests (items from a recorded JSONL with a real `following` call; the row in each
  state; the chip states and actions), then implement, then the UI scenario, then look at the
  screenshots, then typecheck + lint. Commit (WIP).

---

### Task 8: Live check, docs, release commit (lead)

- `tests/claude-compat/claudeCompat.test.ts`: two cases on Haiku with a real playbooks server
  started in the test from the real `createPlaybooks` factory:
  1. The TUI draws "requests your input" after a prompt that asks it to call `following`, and Enter
     accepts. The session file then has a `following` result whose header parses as `accepted`.
  2. A stream-json chat gets a `control_request` elicitation; answering it reaches the tool.
- `docs/adr/0026-playbooks-reach-sessions-over-a-per-session-mcp-token.md`, the `src/main/playbooks/CLAUDE.md`
  rules, `docs/environment.md`, the root `CLAUDE.md` map row.
- `npm version 1.107.0 --no-git-tag-version`, a `CHANGELOG.md` section, the full checks
  (`npm run typecheck && npm run lint && npm test && npm run test:component`, the e2e chat spec, the
  Stop hook with `APIARY_BASE_REF=<main>`), the trim-comments pass on the branch diff, then a
  squash into `main` as `feat(playbooks): 1.107.0 — …`.
