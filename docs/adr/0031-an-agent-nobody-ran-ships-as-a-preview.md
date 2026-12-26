# ADR-0031: Every agent passes one suite, and one nobody has run ships as a preview

- **Status:** Accepted
- **Context:** Codex and OpenCode were written with neither program at hand, from their documentation and source.
  Tests against a stand-in prove only that Apiary agrees with the stand-in.
- **Decision:**
  - One conformance suite (`tests/conformance/`) runs the same cases for every agent. A case never names an agent:
    what an agent can do chooses which half of the case it gets, so "cannot" is tested too.
  - A stand-in refuses what its program refuses, and the refusals are checked at the end of each case. What it says
    and refuses comes from a recording, or else from documentation, and the file says which.
  - `released` needs a live check that passed on a recorded version of the program. Without one the
    agent is a `preview`: labelled wherever it can be chosen, and off until the person switches it on.
- **Alternatives tried:** A stand-in that replays a recording matches messages by method name, so a request with a
  wrong shape passed. A suite per agent: the same promise (a refused permission runs nothing, a stop ends the
  program) was tested for one agent and missing for the next.
- **Consequences:** A new capability does not compile until a case changes with it. A preview becomes released only by
  a live check, never because its tests are green. Do not write a documented shape down as measured.
- **Enforced by:** `tests/conformance/coverage.test.ts` (every capability has a case, no released agent has a gap),
  `scripts/provider-compat.mjs` read by `npm run release`, and `tests/unit/release.test.ts`.

Story: [providers](../architecture/providers.md#one-suite-for-every-agent).
