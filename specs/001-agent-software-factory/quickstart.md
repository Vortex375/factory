# Quickstart & Validation Guide: Agent Software Factory

These are runnable scenarios that prove the factory works end to end. For behaviour details see [contracts/](./contracts/) and [data-model.md](./data-model.md); this guide doesn't repeat them.

## Prerequisites

- Node ≥ 22.19, git, and `pi` ≥ 1.8 configured with at least one model.
- T3 Code ≥ 0.1.16 running: the desktop app, `t3 serve`, or `t3 service`.
- The `factory-pi` provider instance and a full-access token from `factory login`: see [docs/first-start.md](../../docs/first-start.md) steps 2–3.
- The factory CLI on PATH, from the root of this repository:

  ```bash
  npm link
  ```

## 0. Platform check (run first; closes research R3/R6 *verify* items)

```bash
factory doctor
FACTORY_TEST_MODEL=<provider/cheap-model> npm run test:platform   # live T3 + pi, a few cheap-model tokens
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
factory run specs/002-word-count --max-review 1 --max-attempts 2
```

The sample's second feature contains a deliberately contradictory acceptance criterion.

**Expected**:
- Attempt 1 fails and the board shows the open major findings.
- The Supervisor records an investigation and amends the brief.
- Attempt 2 starts with three new threads (`… (attempt 2)`) and fails.
- Either the package is parked with a write-up and the run ends `ended_parked` (exit 2), or the Supervisor waives the contradictory requirement and the run ends `ended_incomplete` (exit 3) with the waiving decision listed in `report.md`. Both pass.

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

## Results

**Run on 2026-12-18:** T3 Code 0.1.16 with the Labs "thread groups" feature on, pi 1.8.0, all roles on `openrouter/qwen/qwen4-35b-a3b`, plus `openrouter/qwen/qwen3.6-flash` for the Reviewer in §7. Each scenario lists the result first, then the bugs it exposed, all fixed and covered by a regression test (107 tests in total).

| § | Result | Notes |
|---|---|---|
| 0 | ✅ | `doctor` all ✓. The platform test passes after the setup in [docs/first-start.md](../../docs/first-start.md). Getting there needed `factory login` (OAuth, full access), launch arguments set in T3's UI (`config.launchArgs`), the T3 transcript shape (`items`/`hasMore`), and tools activated at `session_start`. |
| 1 | ✅ | 107/107 tests pass, typecheck clean. |
| 2 | ✅ with bugs fixed | `--max-parallel 1`. The Supervisor planned 1 package (8 tasks), which was implemented, reviewed, accepted, merged and verified in about 5 minutes, with all tasks checked and `report.md` written. Bugs found: an agent archived its own thread through `mcp__t3-code__t3_thread_organize`, because the block list didn't match pi's `mcp__<server>__` prefix; parameterless tools rejected the dummy arguments the model invented; `terminate` failed on an already-archived thread (`thread_not_sendable`); a failing follow-up effect turned a saved call into "core unreachable", which left `done` unresolved so the core never exited. |
| 3 | ✅ (no parallelism possible) | With `--max-parallel 2` the Supervisor planned 4 packages as a dependency chain (the page imports the CLI module), so nothing could run at the same time. Each unused slot was explained with a `log_decision`, and packages started right after their dependencies merged. |
| 4 | ✅ with bugs fixed | A force-stopped run shows in T3 as `interrupted`, alive but not running. It used to go unnoticed until the 10-minute stuck threshold. Now an interrupted run of a `working` agent counts as a crash (one poll, at most 30 s), and the Supervisor can `nudge_agent` it or `replace_agent`. Also, `t3_thread_force_stop` needs a `runId`, which `terminate` now sends. In the live run the Supervisor read the transcript, nudged the Reviewer, and the package merged. |
| 5 | ✅ after a fixture fix | The first try merged the "impossible" package: the fixture's spec said outright that the criteria contradict and the run was "expected to park", so the Supervisor told the agents to skip scenario 2. Fixes: the fixture is now neutral (`specs/002-word-count`), and the prompts state that guidance cannot waive a spec criterion and that a contradiction is a major finding. On the rerun the Reviewer reported the contradiction as major and attempt 1 failed at `--max-review 1`. The Supervisor then parked the package after investigating, without spending attempt 2 (allowed by its prompt: an agent can't fix a contradiction). The run ended `ended_parked` with exit 2, `main` untouched, the branch kept, and the write-up on the board and in `report.md`. |
| 6 | ✅ | The snapshot, page, server-sent events and board endpoint all serve, and agents link to their T3 threads. Cosmetic: "Last activity" shows an ISO timestamp, not a relative time. |
| 7 | ✅ | The Reviewer threads ran on `qwen3.6-flash` and the others on `qwen4-35b-a3b` (checked in T3). An unknown model exits 1 with `models.reviewer: unknown model …`. The effective config is in `state.json`. |
| 8 | ✅ with bugs fixed | After `kill -9` mid-review and a restart, all live threads were re-adopted, merged work was kept, and the run finished with 4 merges, 8 tasks checked and exit 0. Bug found: re-adoption marked an interrupted agent `idle`, hiding it from crash detection; it now stays `working` and is named in the resume note. |
| Groups | ✅ | With the Labs feature on, every thread joins `Factory · <run id>`. `t3_thread_group` needs `action: "group"` and a UUID id; the id is now derived from the run name, so a resumed run lands in the same group, and resume restores the display name. Without the Labs feature the factory skips grouping. |

No thresholds needed tuning. With this model a package took 1–4 minutes, well within the 10-minute stuck threshold and the 5-minute Supervisor interval.
