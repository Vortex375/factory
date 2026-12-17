# Quickstart & Validation Guide: Agent Software Factory

These are runnable scenarios that prove the factory works end to end. For behaviour details see [contracts/](./contracts/) and [data-model.md](./data-model.md); this guide doesn't repeat them.

## Prerequisites

- Node ≥ 22.19, git, and `pi` ≥ 1.8 configured with at least one model.
- T3 Code ≥ 0.1.16 running: the desktop app, `t3 serve`, or `t3 service`.
- A T3 bearer token for the core:

  ```bash
  t3 auth session issue > ~/.config/factory/t3-token
  ```

  Choose the full-access scope when the command asks.
- The T3 provider instance `factory-pi` (driver `pi`) with launchArgs `["-e", "<this repo>/src/extension/index.ts"]`. `factory doctor` prints the exact settings snippet.
- The factory CLI on PATH, from the root of this repository:

  ```bash
  npm link
  ```

## 0. Platform check (run first; closes research R3/R6 *verify* items)

```bash
factory doctor
node --test tests/platform/        # opt-in: talks to the live T3 + pi, costs a few cheap-model tokens
```

**Expected**:
- `doctor` reports all checks `✓`.
- The platform tests show that:
  - an idle-launched `factory-pi` thread binds to a worktree created by `git worktree add` (R3);
  - the extension resolves `/v1/me` through `T3CODE_THREAD_ID`;
  - an explicit title survives a completed turn (R6);
  - `terminate` archives the thread.

If R3 fails, switch `T3Host.launch` to the fallback described in research R3.

## 1. Deterministic suite (no LLM, no T3)

```bash
npm test          # node --test: unit + integration against FakeHost and temp git repos
npm run typecheck # tsc --noEmit
```

**Expected**: everything passes. The suite covers:
- the transition tables in data-model;
- merge preconditions and R9;
- coverage checks of `plan_packages`;
- stuck and crash detection with a fake clock;
- limits;
- routing rejections;
- resume from `state.json`.

## 2. Smoke run: deliver a feature (US1, US2, SC-001, SC-002, SC-005)

```bash
scripts/make-sample-repo.sh /tmp/factory-smoke      # throwaway repo + speckit feature with 3 small packages
cd /tmp/factory-smoke
factory run specs/001-sample --model <cheap-model> --max-parallel 1
```

**Expected**:
- **In T3 Code:** the "Supervisor" appears, followed by `WP01 - Implementor`, `- Reviewer` and `- Acceptor`, all live, all within 30 s of starting.
- **When the run finishes:**
  - `factory status` shows every package `merged` and the run `finished`;
  - every tasks.md item is checked on the base branch;
  - `git log --merges` shows one `factory: merge WPxx` commit per package;
  - `report.md` exists.
- **Verification:** the Supervisor's `verify_package` passed for each package (see `actions.jsonl`).

## 3. Parallel scheduling (US3, SC-004)

Repeat step 2 with `--max-parallel 2` on the sample. The sample has 2 independent packages and 1 that depends on both.

**Expected**: the independent packages run at the same time. The dependent package starts within one interval after the second merge. No status report flags unused capacity without a matching `log_decision`.

## 4. Recovery drill (US4, SC-003)

During a run:
1. Force-stop the active Implementor's thread from T3 Code. This simulates a crash.
2. In another package, tell an agent in T3 to "stop and wait".

**Expected**:
- The crash is detected and the Supervisor is woken within about 30 s. A replacement `… - Implementor` thread is working within 2 minutes.
- With `--stuck 2`, the idle agent is flagged at the next tick and replaced or nudged.
- Both are logged in `actions.jsonl` with reasons.

## 5. Failure & parking drill (US5, SC-010)

```bash
factory run specs/002-impossible --max-review 1 --max-attempts 2
```

The sample's second feature contains a deliberately contradictory acceptance criterion.

**Expected**:
- Attempt 1 fails and the board shows the open major findings.
- The Supervisor records an investigation and amends the brief.
- Attempt 2 starts with three new threads (`… (attempt 2)`) and fails.
- The package is parked with a write-up.
- The run ends with `ended_parked` and exit code 2.

## 6. Dashboard (US6, SC-006, SC-009)

Open the URL that `factory run` prints.

**Expected**: the counts, packages, agents (with T3 links), action log and boards are all shown. A handoff shows up within 5 s without a reload.

## 7. Models & configuration (US7)

```bash
factory run specs/001-sample --model <m1> --model-reviewer <m2>
```

**Expected**: Reviewer threads use `<m2>` (check the thread's model in T3) and all other roles use `<m1>`. An unknown model makes the command exit 1, naming the setting. The effective config is recorded in `state.json`.

## 8. Restart & resume (SC-008)

Kill the core with `kill -9` mid-run, then run `factory run specs/001-sample` again.

**Expected**: agent threads that are still alive are re-adopted, merged packages are not redone, and the run finishes normally.
