# src/main/statusBar: status-bar plugins

Read with root CLAUDE.md. A status-bar plugin puts an item on the bar along the bottom of the
session area. It is about the whole app, where a session-bar plugin
([`src/main/plugins/CLAUDE.md`](../plugins/CLAUDE.md)) is about one folder and branch. The
built-ins are one usage meter per provider.

## What lives here

- `types.ts`: `StatusBarPlugin` (start, stop, `items()`, `refresh()`, optional `panel()`) and the
  context it is started with (`settings()`, `changed()`).
- `registry.ts`: `StatusBarRegistry`. Registers plugins, starts the enabled ones, routes enable and
  settings changes, answers `items()` and `panel()`.
- `builtin.ts`: `builtinStatusBarPlugins`, those Apiary ships, in the bar's order.
- `usageMeter/`: the meter of any agent whose adapter reports its limits (`usage`). `plugin.ts` reads them while the agent
  is on, `present.ts` draws them. `meterParts.ts` is what it shares with Claude's.
- `claudeUsage/`: Claude's own meter, built by `meter.ts`. `plugin.ts` owns the lifecycle, `poll.ts` one account's state and
  schedule, `usageCommand.ts` runs `claude -p "/usage"`, `limits.ts` reads its report, `tokens.ts` totals tokens from
  transcripts (and collects the limit hits `limitHits.ts` reads), `pricing.ts` estimates cost, `items.ts` and `present.ts`
  turn it all into items and panels.

## The sanctioned way

- **A meter for another agent** needs nothing here: a `meter` row in its descriptor (`shared/providers/`) and a `usage` in
  its adapter. `src/main/app/meters.ts` makes the meters in a loop and asks for the consent the row names. No file here
  names an agent, except in `claudeUsage/` (`tests/unit/architecture/agentsNotNamed.test.ts`). A plugin id is never
  renamed: people's choices are kept under it.
- **Another status-bar plugin**: write the plugin file implementing `StatusBarPlugin` and add it to
  `builtinStatusBarPlugins`. What it needs from outside goes in `BuiltinStatusBarDeps`. Do not register by hand.
- **What crosses to the renderer is data**: items, and panels made of typed sections (`heading`,
  `note`, `table`, `gauges`, `stacked-bars`, `line`) from `src/shared/domain/statusBar.ts`. A new
  kind of section is a new variant there plus its drawing in `src/renderer/features/statusBar/`.
  Never send markup.
- **A meter is drawn from `meters`** (a name of a few letters, a percent, a tone, when it resets); how many of them
  and in what words follows the bar's height (`MeterView`, `features/statusBar/Meters.tsx`). `text` stays its accessible name
  and is drawn only when there are none. A plugin's `refresh` item is then not drawn:
  one button at the end of the meters refreshes every agent's (`RefreshUsage.tsx`).
- **Settings fields** use the existing field kinds, so the Plugins settings section needs no change.
- **Presentation is pure** (`present.ts`) so the wording, colours and tables are tested without a
  clock, network or transcript.
- The renderer reads items through `src/renderer/state/statusBarStore.ts`.

## Tests

- `tests/unit/statusBarRegistry.test.ts`: lifecycle, a throwing plugin, settings routing.
- `tests/unit/usageMeterPlugin.test.ts`, `tests/unit/providers/meters.test.ts`: an agent's meter, and which agents have one.
- `tests/unit/claudeUsage.test.ts`: parsing, pricing, presentation.
- `tests/unit/claudeUsageTokens.test.ts`: `TokenAggregator` reads only appended bytes, starts a rewritten
  file over, and runs one pass for concurrent calls.
- `tests/unit/claudeUsageLimitHits.test.ts`: limit hits from transcripts, and the bar while the limits cannot be read.
- `tests/unit/claudeUsageCommand.test.ts`: the report's shape, the exact command, its environment, one run at a time.
- `tests/unit/claudeUsageAccounts.test.ts`, `tests/component/ui/statusBarAccounts.ui.test.tsx`: one meter per
  signed-in account (`usage` for main, `usage:<id>` for the rest, each with its own limits, backoff and
  timer); the renderer shows the focused session's account (`useAccountUsageItems`).
- `tests/component/statusBar.test.tsx`, `tests/e2e/statusBar.spec.ts`.

## Pitfalls

- **`items()` answers from what the plugin already holds.** The bar redraws often; it must never
  wait on the network. The plugin owns its schedule between `start` and `stop`.
- **A plugin that throws contributes nothing and disturbs nothing else.**
- **The limits come from the installed Claude Code** ([ADR-0030](../../../docs/adr/0030-claude-usage-is-asked-of-claude-code.md)).
  `claude -p "/usage"` calls no model and answers in 4 to 10 s with `usage_report` on its `assistant` line. The shape is not
  documented, so it is parsed defensively: an unknown kind of limit is shown when it names its scope, else ignored. A failed
  run keeps the last answer on screen, marked stale, and backs off, never beyond fifteen minutes. No report at all means
  signed out, a Claude Code too old, or an account with no plan limits; `poll.ts` tells them apart.
- **A Claude Code known to be older than `REPORTS_USAGE_FROM` is never asked** (`isTooOld`): nobody has seen what it does with
  `/usage`, and it might send it to a model. The meter says so, and asks once a look finds a newer one.
- **What waits on a reading can ask why there is none** (`UsageFeed.gapOf`): the residents' settings say it where the pause is set.
- **Every run is a program started**, so runs never overlap (one queue for all accounts) and none is scheduled within a
  minute of the last for that account, whatever the settings say. Only the Refresh button asks sooner.
- **An added account's own login is preferred to its sign-in token** for this command (`usageEnv`): Claude Code reports
  only some limits for a `claude setup-token` token.
- **Claude Code's own limit messages override a stale answer.** When a request is refused for the
  plan's limit, Claude Code writes "You've hit your 5-hour limit · resets 2:20pm" into the session's
  transcript (`isApiErrorMessage`, `error: "rate_limit"`). `TokenAggregator` collects these as it
  totals tokens (`limitHits.ts`), each credited to its session's account (`UsageAccounts.accountOf`);
  a hit newer than the last fetch shows that window as 100% until its reset, on the bar, the
  dashboard and the residents' usage pause.
- **Token totals are incremental.** `TokenAggregator` keeps per file an offset and sums per day and
  model (never one object per message); a file that grew is read from its offset, one that did not
  is read again from 0 and only its own sums are replaced. A message another file counted first is
  remembered as skipped, so rewriting the first file hands it back. A rewrite that leaves the file
  larger looks like an append and is not noticed.
- **Polling speeds up at high usage** (`highUsagePollIntervalSeconds`, at least 60, once the 5-hour window reaches
  `highUsageThreshold`); both are settings.
- **Cost is a list-price estimate**, not an invoice, and understated when a model has no known price.
  The dashboard says so.
- **Privacy mode holds the meter** (`claudeUsage` in `PRIVACY_FEATURES`): until it is allowed in Settings, Privacy, no
  `claude` is started and the item links there. `usageCommand.ts` asks the gate again when a run's turn comes.
  An Allow stored by an older Apiary (`claudeUsageConsent`) becomes this consent once, as `settings.ts` reads the file.
- **Apiary never reads Claude Code's sign-in** (`claude-sign-in-never-read`), and never logs the program's output, which can
  hold account details.
- **A test profile finds no `claude` on `PATH`** (`APIARY_NO_PATH_PROVIDERS`, as for the other providers): the meter then
  shows nothing, as on a machine without Claude Code.
