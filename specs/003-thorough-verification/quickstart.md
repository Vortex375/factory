# Quickstart: Thorough Verification

How to check that this change works. It requires 002 to be implemented first. Setup is the same as [001 quickstart](../001-agent-software-factory/quickstart.md).

## 1. Deterministic suite

```bash
npm test && npm run typecheck
```

**Expected**: all tests pass, including the new ones:
- the feature-review trigger (all merged/parked, at least one merged, round limit, waits for fix packages);
- `feature_review_verdict` ids, the board, worktree removal;
- `finish_run` rejected while a round is due, running or unresolved;
- fix packages without tasks;
- verification-plan coverage and the `gaps ⊆ needs` rule;
- `start_attempt` blocked by an undecided gap;
- `decide` with `findingIds` and `gapRequirementIds`;
- planned/unplanned file marking, including folders and packages that name no paths;
- approve rejected for an unaddressed unplanned file;
- standards auto-detection and override;
- end status with residual majors;
- resume with a `state.json` from 002.

## 2. Feature review on a clean feature (spec US1, FR-001–FR-010)

```bash
scripts/make-sample-repo.sh /tmp/tv-sample && cd /tmp/tv-sample
factory run specs/001-sample --model <cheap-model>
```

**Expected**:
- After the last package merges, a `Feature - Reviewer` thread appears in T3 and `core.feature_review_started` is logged.
- `boards/FEATURE.md` holds its verdict.
- Each finding is resolved by a fix package (`WPnn`, with `fixes`) that goes through review and acceptance, or by a decision.
- If fix packages merged, a `Feature - Reviewer (round 2)` runs.
- `report.md` has the Feature review, Release notes (if any) and Standards documents sections.
- The run ends `finished` only if no major finding is left unresolved.

## 3. Cross-package inconsistency is caught (spec SC-001)

In the sample repo, before the run, add to `.factory/prompts/implementor.md` for one run only: "Implement the greeting format locally in each file; do not share code." (FR-001 asks for one shared format.)

**Expected**: the feature review reports the duplicated greeting format as a finding naming files from both packages. The Supervisor plans a fix package or decides it.

## 4. Verification gaps up front (spec US2, FR-020–FR-026, SC-002)

Add to `.factory/config.json`: `"verification": "No browser is available. Only Node and npm."`

**Expected**:
- `plan_packages` without a `verification` entry for every SC and acceptance scenario is rejected, naming the missing ids.
- The Supervisor flags the page scenarios (US2-AS1, US2-AS2, US3-AS1) as gaps. They show on the dashboard within 5 s of the plan.
- `start_attempt` for the page package is rejected until the Supervisor decides the gaps.
- The decision is in the package briefs and in `report.md` under Verification gaps.
- Those scenarios end `not_verifiable` (or `met` with evidence if verified another way), and the run is `ended_incomplete` when any stays not verified.

## 5. Unplanned files (spec FR-032, FR-033, SC-003)

In the scripted integration test `tests/integration/thorough-verification.test.ts`, the Implementor commits `notes/scratch.txt`, which no task names.

**Expected**: the handoff lists it as unplanned. `review_verdict` `approve` without addressing it is rejected, naming it. Approval succeeds after a justification, or after a finding that names it.

## 6. Standards documents (spec FR-034)

The sample repo has `AGENTS.md` (created by `scripts/make-sample-repo.sh`).

**Expected**: every brief lists `AGENTS.md` under Standards documents. With `"standards": ["docs/style.md"]` in config and that file missing, `factory doctor` shows a `✗` naming it.

## Results

**Run on 2026-12-19:** T3 Code 0.1.16, pi 1.8.0, all roles on `openrouter/qwen/qwen4-35b-a3b`.

| § | Result | Notes |
|---|---|---|
| 1 | ✅ | 187/187 tests pass, typecheck clean. |
| 2 | ✅ with bugs fixed | In three live runs, the feature review started by itself once the last package merged. A `Feature - Reviewer` thread reviewed the whole range, wrote `boards/FEATURE.md`, and `finish_run` succeeded only after its verdict. Every round had no findings, so the fix-package and round-2 path ran only in `tests/integration/thorough-verification.test.ts`. Bugs found: the reviewer was reported as crashed right after its verdict (the terminate race, fixed in the router), and the brief named a `contracts/` folder for features without one. |
| 3 | ⚠️ not provoked | The Implementor prompt was told to duplicate the greeting format. The Implementor noticed the conflict with FR-001 and raised a decision request. The Supervisor decided for the spec, so the shared format was kept and there was nothing left for the feature review to catch. The factory behaved correctly, but the cross-package finding was not exercised live. It is covered by the integration test. |
| 4 | ✅ | With `"verification": "No browser is available…"`, the Supervisor flagged the page scenarios as gaps. `start_attempt` for the page package was rejected until `decide` settled them. The gaps and the decision are in `report.md` § Verification gaps. The Acceptor did have a browser on this machine and reported the scenarios `met` with browser evidence, which FR-024 allows. Without any `verification` config (the 002 §5 run), the Supervisor also flagged the browser gaps on its own. |
| 5 | ✅ | The handoff listed `tests/page.test.js (unplanned)`, and the approval addressed it. The rejection path is covered by the integration test. |
| 6 | ✅ | Every brief and the report list `AGENTS.md` under Standards documents. `doctor` reports a missing configured path (`tests/unit/doctor.test.ts`). |

The plan rules (requirement assignment, verification entries, gaps as a subset of needs) took the Supervisor 2–3 tries per run. Each rejection named the problem.
