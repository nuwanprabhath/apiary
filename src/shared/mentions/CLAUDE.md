# src/shared/mentions — what a message's prose mentions

Read with root CLAUDE.md. Pure code, used by the renderer (`ui/message/mentionMarkup.ts`) and main
(`main/git/gitService.ts`).

- **No model is involved.** Claude writes references the way the forge spells them (`#3202`,
  `!1713`); Apiary links them when it draws the text, from the session's `origin` remote. There
  is no system prompt for it, and none is needed.
- **The registry.** `MENTION_KINDS` (`kinds.ts`) is a `Record` of `MentionKind`s: a global
  `pattern` and a `resolve(match, context)` that returns a target (`{ kind: 'link', href }` or
  `{ kind: 'file', text }`) or null when this context has none. `findMentions` runs every kind over
  one prose text node, drops matches inside a URL, and keeps the longest match where two overlap
  (a project-qualified `#12` over the bare one). Code blocks, inline code and existing links never reach it
  (`markMentions` skips them).
- **Context.** `MentionContext` is `{ repo, host?, files }`: `repo` is a `RepoWebLocation` main works out
  from `git remote get-url origin` (`parseRepoWebLocation`, `repoWebLocation` IPC, cached per
  folder against the repository `config` mtime); `files` is whether VS Code can open a file. A
  session whose folder is gone or is no repository gets the project its own file links to most
  (`mostMentionedRepo` in `mentionedRepo.ts`, over the file's last 4 MB, `main/git/mentionedRepoCache.ts`).
  A resident popup's context is the project in the option its kind marks `linksReferences` (the MR
  desk's and Scout's `project`, a user kind's text field with `"linksReferences": true`, through
  `gitlabProjectWebLocation`). `host` is the forge with no project (its `webUrl` only the origin):
  the GitLab origin the repositories of Apiary's sessions share, the most common one when they span
  several (`commonForgeHost`, read by `useKnownGitlabHost` in `renderer/state/knownRepos.ts`), given
  to every session view and resident chat.
- **The rule, the same in every session view and resident chat:** a reference links wherever Apiary
  knows which project it belongs to. A bare `#12`, `!34` or pipeline id needs `repo`; a
  project-qualified reference (its project path, then `#12`) links on `repo`'s host, else on `host`; nothing known, nothing
  links. Every reference link, Apiary's or one Claude wrote as a markdown link, has its copy button
  and its hover card ([`features/references/CLAUDE.md`](../../renderer/features/references/CLAUDE.md)).
- **Pipeline ids** (`gitlab-pipeline`): a number of six or more digits that the same sentence has
  just called a pipeline ("pipeline 3172405588", "pipelines (…) and …"), GitLab only.
- **Patterns guard their edges.** `REF_BEFORE`/`REF_AFTER`: never glued to a word, a path, a query
  or another reference; `#N` is digits only, so `#heading` and `#fff` are not references, and a
  six-digit `#N` after `property:` is a colour.
- **Adding a kind** (a Jira key, a commit sha): one entry in `MENTION_KINDS` with a test in
  `tests/unit/mentions.test.ts`. Its `href` must be built from the context, never copied from the
  text beyond the matched id, since it becomes a real link.
- **User-defined kinds, later.** `findMentions` takes `extra`, a record of further kinds. A
  Settings list of `{ pattern, urlTemplate }` (a Jira key pattern and the Jira browse URL with `$0`)
  becomes kinds there: the pattern compiled with the `g` flag, `resolve` filling `$0`/`$1` from the
  match. Not built yet: no setting, no UI.
