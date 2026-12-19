# Quickstart: Verifiable Delivery

How to check that this change works end to end. Setup is the same as [001 quickstart](../001-agent-software-factory/quickstart.md): T3 and pi configured per `docs/first-start.md`, and a sample repo from `scripts/make-sample-repo.sh`.

## 1. Deterministic suite

```bash
npm test && npm run typecheck
```

**Expected**: all tests pass, including the new ones:
- spec parsing: FR/SC items with continuation lines, `USN-ASk` scenarios, contract files, duplicate ids;
- plan rejection for an unassigned requirement;
- requirement report validation in review and acceptance;
- `not_met` turned into a major finding;
- ticking only done tasks;
- open tasks needing a decision;
- `decide` waivers and their scope;
- end-status computation;
- queue exit-code severity;
- resume of a `state.json` written before this change.

## 2. Ledger on a clean feature (spec FR-001–FR-010, SC-001, SC-003)

```bash
scripts/make-sample-repo.sh /tmp/vd-sample && cd /tmp/vd-sample
factory run specs/001-sample --model <cheap-model>
```

**Expected**:
- Every package brief has a Requirements section that quotes FR-001…, SC-001…, US1-AS1… word for word.
- `ledger.jsonl` has Reviewer and Acceptor entries for every assigned requirement, each with evidence.
- The dashboard's Requirements table is all `met`, or `out_of_scope` with a reason.
- The run ends `finished` with exit 0.
- `report.md` ends with the generated Outcome and Requirements sections.

## 3. Missed requirement becomes a decision (spec US3, SC-005, SC-006)

```bash
factory run specs/002-word-count --model <cheap-model> --max-review 2
```

The feature's acceptance scenarios US1-AS1 and US1-AS2 contradict each other.

**Expected**:
- The Reviewer reports US1-AS2 `not_met`. The work returns with `[REQ US1-AS2]` as a major finding.
- An agent raises a decision request. The Supervisor decides it with `waiveRequirements: ["US1-AS2"]` and a reasoning.
- The package merges. `report.md` lists the decision under "Decisions made by the Supervisor", and shows US1-AS2 as `waived`.
- The run ends `ended_incomplete` with exit 3. No input from you is needed at any point.
- This replaces 001 quickstart §5's expectation of `ended_parked` for this feature, since the Supervisor may now waive instead of park. Parking remains possible when it chooses to.

## 4. Honest task completion (spec US2, SC-002)

Using a scripted run (integration test), or a live run where the Acceptor is told on the board to report one task not done:

**Expected**:
- A `complete_package` that leaves a task not done, with no decision allowing it, is rejected, naming the task.
- After a decision lists the task in `allowOpenTasks`, completion succeeds. Only the done tasks are `[x]` in tasks.md on the base branch.
- The open task appears in `report.md` under "Open tasks" with its reason and decision id.
- The run ends `ended_incomplete`.

## 5. Queue behaviour (spec FR-025)

```bash
factory run specs/002-word-count specs/001-sample --model <cheap-model>
```

**Expected**: the first run ends `ended_incomplete`, the queue continues, the second ends `finished`, and the command exits 3.

## 6. Dashboard (spec SC-004)

While run §3 is going, open the dashboard.

**Expected**: the decision request appears within 5 s of being raised, with its age, and moves to "decided" within one Supervisor wake-up.

## Results

**Run on 2026-12-19:** T3 Code 0.1.16, pi 1.8.0, all roles on `openrouter/qwen/qwen4-35b-a3b`. The 003 changes were in the same build, so these runs also went through the verification plan and the feature review.

| § | Result | Notes |
|---|---|---|
| 1 | ✅ | 187/187 tests pass, typecheck clean. |
| 2 | ✅ | `specs/001-sample` (14 requirements, including two contract files) ended `finished`. Every requirement was `met`, with evidence in `ledger.jsonl` and the Requirements table of `report.md`. The Supervisor's first plans were rejected, naming the unassigned requirement ids, and it fixed them on retry. |
| 3 | ✅ | `specs/002-word-count`: the Reviewer reported the contradiction, an agent raised D001, and the Supervisor waived US1-AS2 with reasoning. The package merged and the run ended `ended_incomplete (1 waived)`. The decision is in `report.md`. No input was needed. |
| 4 | ✅ (integration test) | Covered by `tests/integration/merge-safety.test.ts` and `verifiable-delivery.test.ts`. No live run left a task open. |
| 5 | ✅ with a bug fixed | `run specs/002-word-count specs/001-sample`: incomplete, then finished, exit 3. Bug found: the second run failed with "workspace is already registered to a project", because `ensureProject` read only the first page of T3's paged project list. |
| 6 | ⚠️ not watched live | The dashboard was not watched during the runs. The snapshot's `decisions` (open first, with age) is covered by `tests/unit/dashboard.test.ts`, and the SSE update path is unchanged from 001. |

A second bug was found in the first live run: a terminated agent (the feature reviewer, right after its verdict) was reported as crashed. `router.terminate` recorded the termination only after T3 had stopped the thread, and a status poll in between saw the interrupted thread. Both bugs are fixed and have a regression test.
