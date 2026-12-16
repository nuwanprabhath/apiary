# Reference links and their hover cards

`#12`, `!34`, `group/project#12` and a GitLab pipeline number the sentence calls a pipeline ("MR
pipeline 3172405588") are links (`a.ref-link`) in messages, in the pane title and in resident chats;
links Claude writes to an issue (`…/-/issues/N` or `…/-/work_items/N`), merge request, pipeline or
GitHub Actions run stay plain `a[href]` and get the same card. Resting on one
opens a card with what GitLab or GitHub says about it, read through `glab` or `gh` (Apiary never
holds a token). Source: `src/shared/mentions/` (its `CLAUDE.md`), `src/renderer/features/references/`
(its `CLAUDE.md`), `src/main/git/forgeRefDetails.ts`.

## Sub-features

- Which project: the session folder's git remote; in a folder with no repository (or one that is
  gone), the project the session's own merge request, issue and pipeline URLs name most
  (`mentionedRepo.ts`). Pipeline numbers are linked on GitLab only.
- The card, `reference-card` (`role="group"`, not a tooltip since it holds a button; document-wide, so title, chat and resident links all
  get it), opens after 350 ms (`HOVER_DELAY_MS`, `ui/HoverCard.tsx`) on pointer or focus and closes
  250 ms after leaving, or on Escape. While reading it says "Reading it from <host>…".
- Issue or MR: `reference-card-state` (`data-state` `open` / `draft` / `merged` / `closed` /
  `locked`), `reference-card-title`, the description's opening, author, assignees, reviewers,
  branches, pipeline, milestone, labels, updated; `reference-card-unavailable` when it could not be
  read ("Could not read it from …").
- Pipeline or Actions run: `reference-card-state` (its status), the MR or branch, commit, who started
  it, timing, `reference-card-jobs` (counts) and `reference-card-failed` (failed jobs and stage).
- A click opens the link in the browser through main; a title link starts no rename.
- Each reference link drawn in a message carries a copy button, `ref-copy` (above the link, below it
  with `data-below` when a scroller would clip it): a click copies the reference as written, sets
  `data-copied`, and opens nothing. A markdown link Claude wrote to an issue or MR is a plain `a[href]`
  (no `ref-link` class, wrapped in `.ref-link-wrap`) that gets the card, and the copy button only when
  its text is itself a reference (`#2744`, `!34`, `group/project!34`: `REFERENCE_TEXT` in
  `ui/message/mentionMarkup.ts`); a link reading "the MR" or a bare URL gets no `ref-copy`. Pane-title links have no copy
  button. The card's `reference-card-copy-link` copies the full URL ("Copied").
- A project-qualified reference (`group/project!12`) links on the known GitLab host even in a folder
  with no repository and in residents' chats; in the pane title it links only with a repository.
- Regent has no project of its own: its chat links `#N` and `!N` to the one project the MR desk and
  Scout name, and links none when they name different ones (`referenceProject`,
  `src/shared/mentions/gitlabProject.ts`).

## How to get to it (user POV)

Rest the pointer on a `!N`, `#N` or pipeline link in a session's title or messages.

## Driving it with launchApiary

The bundled fakes cannot fill a card: `fake-glab.sh` exits unless `--all`, and `fake-glab-api.sh`
prints only `{"state":"merged"}` (a card needs `title`, a pipeline `status`), so both show
`reference-card-unavailable`. Write a stand-in `glab` that answers by the last argument:
`…/merge_requests/N` and `…/issues/N` with REST JSON (`title`, `state`, `author.username`,
`labels`, `source_branch`), `…/pipelines/N` with `status`, `ref`, `sha`, `duration`, `user`, and
`…/pipelines/N/jobs…` with `[{ name, status, stage, allow_failure }]`; pass it as `glabPath`, with
`gitlabRemote: true` and a `sessionTitle` naming an MR. Stub `shell.openExternal` in main. Move the
mouse onto the link with `page.mouse.move` (a hover card needs the pointer to rest).
`drives/features-1-104.verify.ts` proves the title MR's card, then a scratch-folder session (an
`extraSessions` entry, no repository) whose message links `!1881` and a pipeline number to the
project of the MR URL it names, and the pipeline's card with its failed job.
`drives/features-1-113.verify.ts` hovers a markdown `[#2744](…/-/work_items/2744)` link: the card is
an issue card, the stand-in `glab` was asked for `projects/grp%2Fproj/issues/2744`, and the link has
its `ref-copy`.

## Gotchas

- Answers are cached a minute per reference, failures 20 s (`FRESH_MS`, `FAILED_MS`).
- No e2e spec covers the card; its states are in `tests/component/referencesFeature.test.tsx`,
  `referenceLinks.test.tsx` and `tests/component/ui/referenceCard.ui.test.tsx`.
- Real GitLab or GitHub needs a signed-in `glab` / `gh` and the network: unreachable here.
