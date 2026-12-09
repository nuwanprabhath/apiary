# ADR-0025: Each long-lived child runs in its own systemd scope

- **Status:** Accepted
- **Context:** On Linux, Electron puts Apiary in one `app-apiary-<pid>.scope`, and every terminal,
  chat and resident landed in it. systemd-oomd kills a whole leaf cgroup, so one runaway agent took
  all of Apiary and every session with it.
- **Decision:** Every long-lived child (terminal, chat, resident) starts through
  `systemd-run --user --scope --expand-environment=no` in a scope of its own, with `oom_score_adj`
  raised to 500, when a startup probe shows a scoped shell keeps its pid. Short `claude -p` calls
  stay in Apiary's scope.
- **Alternatives tried:** The single app scope, Electron's default: oomd killed it whole on
  2026-12-09 at 35.4 GB. `ManagedOOMPreference=avoid` on Apiary's scope cannot help, because
  systemd honours it only for cgroups owned by root. Scope mode with environment expansion on
  rewrites `$0`, `$@` and any `$` in a prompt, so expansion is off.
- **Consequences:** A new long-lived child passes `isolate` to `spawnLoginShell`, or a memory kill
  takes Apiary again. Do not try to protect Apiary's own scope instead: oomd will not honour it.
- **Enforced by:** `tests/unit/processIsolation.test.ts` (the scope command, the probe, kill
  causes). That a new long-lived child passes `isolate` is judgment: `isolate` is optional because
  short-lived calls must not take a scope each.

The story and the rest of the design: [memory resilience](../architecture/memory-resilience.md).
