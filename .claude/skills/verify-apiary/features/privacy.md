# Privacy (strict mode, consents, retention, purge, export)

Settings → Privacy says what Apiary sends off the machine on its own, holds each automatic feature
until the person allows it, and keeps, purges and exports Apiary's own data. Main side:
`src/main/privacy/` (its `CLAUDE.md`), `src/main/app/privacyContainer.ts`,
`src/main/app/privacyTargetsContainer.ts`; shared: `src/shared/domain/privacy.ts`; decision:
ADR-0024.

## Sub-features

- Privacy mode, `privacy-strict` (a switch), on by default. Turning it off opens
  `privacy-consent-dialog` listing every listed feature not yet allowed (`privacy-disclosure-<feature>`);
  `privacy-consent-cancel` is the default and keeps it on, `privacy-consent-allow` turns it off.
  Turning it on asks nothing.
- What leaves this machine, `privacy-recipients`: one `privacy-row-<feature>` per feature in
  `PRIVACY_FEATURES` (`backgroundDigest`, `residentCycles`, `slackBridge`, `gitlabLookups`,
  `spellDictionaries`, and proactive mode's `proactiveRegent`, `proactiveSlack`, `gitlabWatching`,
  `presenceDetection`, `learningFromActions`, the meter's `claudeUsage`, and `helpersRead<Agent>` for each other agent in use), each with `privacy-allow-<feature>` (opens the same dialog for that one) or
  `privacy-withdraw-<feature>` (a confirm with `privacy-withdraw-purge`, "Also delete what it
  produced", worded per feature for `proactiveRegent` and `learningFromActions` (offers, goals,
  activity and learned rules) and `proactiveSlack` (Regent's Slack posts from the last 7 days), and `privacy-withdraw-cancel` / `-confirm`). A consent recorded by the v4 settings
  migration reads "Allowed — you had this on in an earlier version". Two rows are listed but not
  gated: update checks, and your own sessions with each agent that is on (`privacy-row-sessions-<id>`).
- Retention, `privacy-retention` (days, 1–3650, saved at once): the daily sweeper prunes digests,
  pasted images, scheduled-message logs, resident chat history and what the resident programs keep
  older than this, Slack's waiting replies after a day, proactive mode's data, and resident folders
  that are no longer configured (`SWEEP_STEPS` in `src/main/privacy/retentionSweeper.ts`).
- `privacy-purge` opens `privacy-purge-dialog` (a box per item, `privacy-purge-<key>`: `searchIndex`,
  `digests`, `logs`, `residentHistory` "Resident chats, notes and what they keep (MR desk drafts,
  Scout's tickets, with your notes and backlog), sessions' escalations to Regent, …", `slackMessages`, `pastedImages`, `scheduledLogs`, `sessionMetadata` "Session names
  and notes" (unchecked), `proactiveData` "Proactive mode: offers, goals, activity, learned rules,
  routines, status commands and the GitLab token", `providerJournals` "Apiary's copies of chats" (unchecked, only with an agent whose chats Apiary copies); `privacy-purge-cancel`;
  `privacy-purge-confirm` disabled with nothing ticked), then `privacy-purge-result`. Nothing under
  the Claude config root is touched.
- `privacy-export` opens main's folder dialog and writes `apiary-export-<date>/`, with what Scout and
  MR Desk keep as `residents/<id>/tka.json` (Scout's tickets with your notes and backlog) and
  `mra.json`.
- Regent's escalations (`escalations.json`) and the sessions it watches (`regent-sessions.json`) are
  purged with `residentHistory`, swept with it, and exported.
- Elsewhere: a resident card's `resident-digest-paused-<id>` ([residents.md](residents.md)), the
  Slack section's waiting line ([slack.md](slack.md)), and Diagnostics' "Privacy mode keeps logs at
  most 7 days."
- With another agent in use there are also its consent (`helpersReadAntigravity`, `helpersReadCodex`,
  `helpersReadOpenCode`: Regent and the other Claude helpers reading its sessions; listed too once given) and the purge box `privacy-purge-providerJournals`
  (Apiary's copies of its chats; the sessions stay listed, an open chat is left and counted in the result).
  Retention trims those copies and an export holds them, under `journals/<agent>/`.

## How to get to it (user POV)

Settings (Cmd+,) → Privacy, after General. Settings search finds it by privacy, GDPR,
consent, purge, delete, export, retention, data, Anthropic, Slack or GitLab. In a remote window it
edits the work machine's consents.

## Driving it with launchApiary

Open Settings with `apiary:open-settings-dialog`, click `settings-nav-privacy`. Proof:
`privacy-strict` is checked; clicking it shows `privacy-consent-dialog` with a
`privacy-disclosure-<feature>`; `privacy-consent-cancel` leaves it checked; `settings.json` in
userData holds `gdprStrictMode: true`. The harness writes an unversioned `settings.json`, so the v4
migration runs on it and strict mode is on. `tests/e2e/settings.spec.ts` does these steps inside its
relaunch test. `drives/features-1-104.verify.ts` does the strict-mode steps and opens the purge
dialog (proof: the item labels, `residentHistory` ticked, `sessionMetadata` not), then cancels.

## Gotchas

- To see a gated feature run in a drive, seed `gdprStrictMode: false` (or a consent in
  `privacyConsents`) in the launch settings.
- Export has no `APIARY_*` answer for its folder dialog, so a drive cannot complete it without a
  native dialog: leave it out.
- The purge's search-index item rebuilds the index from the sessions still listed, so `search.db`
  is not empty afterwards; removed sessions are no longer in it.
- No e2e spec drives purge, withdraw or the retention input; their states are in
  `tests/component/ui/privacy.ui.test.tsx` and `tests/component/privacySection.test.tsx`.
