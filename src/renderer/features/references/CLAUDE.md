# src/renderer/features/references: the hover card on issue, merge request and pipeline links

Read with root CLAUDE.md.

- `ReferencesView.tsx`: mounted once per window (`App.tsx`). It listens on the document, so every
  link to an issue, merge request, pull request, GitLab pipeline or GitHub Actions run gets the card: a `#12`/`!34` Apiary linked
  (`ui/message/mentionMarkup.ts`) and a link Claude wrote. Which links count is
  `parseForgeRefUrl` (`shared/domain/forgeRef.ts`); main checks the URL again before it runs anything.
- `ReferenceCard.tsx`: what the card says; a pipeline's facts are `PipelineCard.tsx` (its jobs come
  from a second `glab`/`gh` call, and the card still answers when that one fails). Data comes from `forgeRefDetails` (`state/mentions.ts`),
  which main answers through `glab`/`gh` (`main/git/forgeRefDetails.ts`, cached a minute).
- `CopyLink.tsx`: the card's one action, "Copy link" (the full URL). Every reference link also
  carries a copy button of its own (the reference as written), drawn by `mentionMarkup.ts` and
  handled in `MarkdownText.tsx`: one Apiary linked, and one Claude wrote as a markdown link
  (`withReferenceCopyButtons`, run on every rendered message whatever its context).
- **The rule, everywhere alike** (every session view and every resident chat): a reference links
  wherever Apiary knows which project it belongs to (a bare `!34` with a project, one qualified by its
  project path with just the GitLab host; how each is known: the "Context" bullet of
  [`shared/mentions/CLAUDE.md`](../../../shared/mentions/CLAUDE.md)), and every reference link,
  however it was made, has its copy button and its hover card.
  `tests/component/referenceConsistency.test.tsx` checks it place by place.
- Tests: `tests/component/referencesFeature.test.tsx` (a real pointer), `tests/component/refCopy.test.tsx`, `tests/component/ui/referenceCard.ui.test.tsx`,
  `tests/unit/forgeRefDetails.test.ts`.

Pitfalls:

- The card is placed against the link's live rectangle on every scroll and resize; a stored rectangle
  left it off the window after a resize. It closes when the link leaves the page.
- A reference link carries no `title`: the native tooltip sat over the card.
- The card is a `role="group"` (with `data-popup` for the UI audit), not a tooltip: it holds the
  Copy link button, and a tooltip is never interactive. The pointer reaches it across the gap
  (`CLOSE_DELAY_MS`); focus never moves into it, so from the keyboard the link's own copy button is
  the way to copy.
- The copy button of a reference floats just above the link (right edges aligned, on the floating
  surface), so the line reads exactly as without it; `placeRefCopy` flips it below when a clipping
  ancestor would cut it off. The card is placed against the link and its button together
  (`ReferencesView`), so it opens clear of the button on either side. Beside the link, the button
  covered the next reference in `!2113; #404`; a slot after the link left a gap after every reference.
