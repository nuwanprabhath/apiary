# Proactive Regent (`main/proactive/`)

Read with root CLAUDE.md. Regent notices what needs the person (a session's question, a failed
pipeline, a due routine), decides whether and how to reach them, and offers the next step. Off by
default; shadow mode (offers recorded, nothing sent or run) on by default.

## Units

| Unit | Owns |
| --- | --- |
| `offers.ts` | `transition`, the only way an offer changes state, and `OfferBook`, the offers in memory |
| `proactiveStore.ts` | the two private userData files (listed in `docs/environment.md`); saves coalesced to one per 2 s |
| `proactiveService.ts` | offers, goals, rule actions and undo for the IPC surface; tells every window after a change |
| `hours.ts` | `inWindow`, `inQuiet`, `localDate`: a window crossing midnight belongs to its start's day |
| `presence.ts` | `derivePresence`: here, in Apiary, away or outside hours from a probe and the settings |
| `policy.ts` | `decide`: the reach ladder (drop, wait, wake with a reach) and `BASE_IMPORTANCE` |
| `reach.ts` | `ReachLimiter`: one non-urgent Slack post per 30 minutes, the rest batched |
| `ports.ts` | interfaces for everything outside this folder (glab, sessions, actions, presence, check-backs, goals) |

## Rules

- This folder imports only `exec`, `fs` and `log` (`MAIN_EDGES`). The rest of main (driving,
  residents, sessions) is reached through the interfaces in `ports.ts`, which the container fills.
- Every offer state change goes through `transition`: a second answer changes nothing and says who
  answered first.
- Untrusted session text is fenced `<<<UNTRUSTED` … `>>>` wherever it reaches Regent, and the log never
  gets conversation content.
- Settings live in `shared/settings/proactiveSettings.ts`; the types in `shared/domain/proactive.ts`.
