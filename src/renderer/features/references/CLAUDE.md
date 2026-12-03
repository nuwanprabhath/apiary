# src/renderer/features/references: the hover card on issue, merge request and pipeline links

Read with root CLAUDE.md.

- `ReferencesView.tsx`: mounted once per window (`App.tsx`). It listens on the document, so every
  link to an issue, merge request, pull request, GitLab pipeline or GitHub Actions run gets the card: a `#12`/`!34` Apiary linked
  (`ui/message/mentionMarkup.ts`) and a link Claude wrote. Which links count is
  `parseForgeRefUrl` (`shared/domain/forgeRef.ts`); main checks the URL again before it runs anything.
- `ReferenceCard.tsx`: what the card says; a pipeline's facts are `PipelineCard.tsx` (its jobs come
  from a second `glab`/`gh` call, and the card still answers when that one fails). Data comes from `forgeRefDetails` (`state/mentions.ts`),
  which main answers through `glab`/`gh` (`main/git/forgeRefDetails.ts`, cached a minute).
- Tests: `tests/component/referencesFeature.test.tsx` (a real pointer), `tests/component/ui/referenceCard.ui.test.tsx`,
  `tests/unit/forgeRefDetails.test.ts`.

Pitfalls:

- The card is placed against the link's live rectangle on every scroll and resize; a stored rectangle
  left it off the window after a resize. It closes when the link leaves the page.
- A reference link carries no `title`: the native tooltip sat over the card.
- The card is a `role="tooltip"` with nothing to press, so the pointer may cross it and nothing needs focus.
