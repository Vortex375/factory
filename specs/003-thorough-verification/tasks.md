---
description: "Task list for 003-thorough-verification"
---

# Tasks: Thorough Verification

**Input**: Design documents from `specs/003-thorough-verification/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (deltas to 001/002), quickstart.md. **002-verifiable-delivery must be implemented first.**

**Tests**: Required by the constitution (Principle V). Test tasks come first in each story and must fail before the implementation.

**Organization**: Tasks are grouped by user story so each story can be implemented and tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: The user story this task belongs to (US1, US2, US3)
- Paths are repository-relative. Constrained fields cite `data-model.md` as `Entity.field`.

---

## Phase 1: Setup (Shared Infrastructure)

- [ ] T001 [P] Make `scripts/make-sample-repo.sh` create a short `AGENTS.md` in the sample repo, so standards detection has something to find (quickstart §6).

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Types, config, brief additions and the git helpers that all stories use.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [ ] T002 Extend `src/core/types.ts` per data-model.md:
  - add `featureReviewer` to `Role` (`data-model.md Role`);
  - add the types `FeatureReview` (`data-model.md FeatureReview.round`, `FeatureReview.state`), `FeatureFinding` (`data-model.md FeatureFinding.id`, `FeatureFinding.severity`, `FeatureFinding.resolvedBy`) and `VerificationEntry` (`data-model.md VerificationEntry.method`, `VerificationEntry.gaps`, `VerificationEntry.gapDecisionId`);
  - add the fields `Run.featureReviews`, `Run.verification`, `WorkPackage.fixes` (`data-model.md WorkPackage.fixes`), `Attempt.releaseNotes`, `Agent.round` (`data-model.md Agent.round`), `Decision.findingIds` and `Decision.gapRequirementIds` (`data-model.md Decision.findingIds`, `Decision.gapRequirementIds`);
  - add the config fields `maxFeatureReviewRounds`, `verification` and `standards` (`data-model.md Config.maxFeatureReviewRounds`, `Config.verification`, `Config.standards`).

  New `Run`, `WorkPackage` and `Attempt` fields are optional, for resume.
- [ ] T003 [P] Write `tests/unit/config.test.ts` additions (must fail first):
  - `maxFeatureReviewRounds` defaults to 2 and rejects values below 1;
  - `standards` auto-detection returns only the existing files from contracts/config.md's list, in that order;
  - a configured `standards` replaces detection;
  - `modelFor(config, "featureReviewer")` falls back to `models.reviewer`, then to `defaultModel`.
- [ ] T004 Implement T003 in `src/core/config.ts`:
  - add the default and validation (`data-model.md Config.maxFeatureReviewRounds`);
  - add `standardsDocs(repoRoot, config)` (`data-model.md Config.standards`);
  - add the `modelFor` fallback for `featureReviewer`.

  Add `--max-feature-review <n>` to `src/cli.ts`.
- [ ] T005 [P] Add a test to `tests/unit/titles.test.ts`, then implement `titleFor("featureReviewer", undefined, round)` in `src/core/titles.ts`, returning `Feature - Reviewer` or `Feature - Reviewer (round N)` (`data-model.md Agent.title`).
- [ ] T006 [P] Add `addDetachedWorktree(repo, path, sha)` and `changedFiles(worktree, base)` (`git diff --name-only <base>...HEAD`) to `src/core/git.ts`, with tests in `tests/unit/git.test.ts` against a temporary repo.
- [ ] T007 Add "Verification environment" (when `config.verification` is set; `data-model.md Config.verification`) and "Standards documents" (`standardsDocs`, or `none found`) to the Supervisor brief in `src/core/supervisor.ts` and to `briefFor` in `src/core/tools/supervisor.ts` (contracts/factory-tools.md § Briefs). Default the new state fields to `[]` on load in `src/core/store.ts`.
- [ ] T008 Add a resume test to `tests/integration/resume.test.ts`: a `state.json` written by 002, without the 003 fields, resumes with empty `featureReviews` and `verification`.

**Checkpoint**: Config, titles, git helpers and briefs are ready; the 002 suite still passes.

---

## Phase 3: User Story 1 - The whole feature is reviewed before the run ends (Priority: P1) 🎯 MVP

**Goal**: After every package has merged or parked, a fresh feature reviewer reviews the whole feature. Every finding is resolved by a fix package or a decision. Rounds repeat up to the limit. Residual majors make the run incomplete. Release notes reach the report.

**Independent Test**: A scripted run in which two packages merge. A `Feature - Reviewer` is launched, and `finish_run` is refused. The scripted reviewer reports one major finding. A fix package without tasks goes through the pipeline. Round 2 reports nothing, and the run ends `finished`. With `maxFeatureReviewRounds: 1` and the finding left by a decision, the outcome follows the 002 rules. With it unresolved at the limit, the run ends `ended_incomplete` (spec US1, SC-001, SC-005).

### Tests for User Story 1 (write first, must fail)

- [ ] T009 [P] [US1] Write `tests/unit/featureReview.test.ts`. It covers:
  - `due(run)` per research.md R2: all packages merged or parked, at least one merged, no round running, the last round's fix packages done, under the limit (`data-model.md FeatureReview.round`, `Config.maxFeatureReviewRounds`);
  - all parked → never due;
  - `unresolved(run)` lists the last round's findings without `resolvedBy` (`data-model.md FeatureFinding.resolvedBy`).
- [ ] T010 [P] [US1] Add to `tests/unit/supervisor-tools.test.ts`:
  - `finish_run` is rejected while a round is due, running, or below the limit with unresolved findings, with `allowedNext` naming the next step;
  - `plan_packages` accepts a package with `fixes` and no tasks, and rejects one with neither, and one whose `fixes` id is not from the last done round (`data-model.md WorkPackage.fixes`);
  - `decide` with `findingIds` resolves them (`data-model.md Decision.findingIds`);
  - a fix package's brief quotes its findings with their locations.
- [ ] T011 [P] [US1] Add to `tests/unit/report.test.ts`:
  - `endStatus` is `ended_incomplete` when the last round is at the limit with an unresolved major, and not when only minors remain;
  - the Feature review, Release notes and Standards documents sections follow contracts/run-folder.md.
- [ ] T012 [P] [US1] Write `tests/integration/thorough-verification.test.ts` (FakeHost, temporary repo, scripted agents), covering the Independent Test above. Also assert:
  - the feature reviewer's worktree is detached at the base head and removed after the verdict;
  - `boards/FEATURE.md` exists;
  - `core.feature_review_started` and `core.feature_review_done` are logged;
  - a core restart during a running round re-adopts the reviewer (`data-model.md FeatureReview.state`).

### Implementation for User Story 1

- [ ] T013 [US1] Implement `src/core/featureReview.ts` until T009 passes:
  - `due(run)` and `unresolved(run)`;
  - `startRound(ctx)`: creates the worktree with `addDetachedWorktree` at `.factory/<run>/worktrees/feature-r<N>`, records `FeatureReview` (`data-model.md FeatureReview.worktreePath`, `FeatureReview.baseRange`), logs `core.feature_review_started`, and delivers the brief to role `featureReviewer`;
  - `finishRound(ctx, verdict)`: assigns ids `R<round>-F<k>` (`data-model.md FeatureFinding.id`), writes `boards/FEATURE.md`, terminates the agent, removes the worktree, logs `core.feature_review_done`, and wakes the Supervisor.
- [ ] T014 [US1] Make `src/core/router.ts` resolve and launch the `featureReviewer` agent from the running round (`data-model.md Agent.round`) instead of a package attempt, with the cwd set to the round's worktree and the title from T005. Make `src/extension/index.ts` accept the role if it validates roles.
- [ ] T015 [US1] Call `featureReview.due` → `startRound` from `src/core/scheduler.ts` after every package change (merge, park, cleanup), and in `src/core/run.ts` on resume.
- [ ] T016 [US1] Add the `feature_review_read` and `feature_review_verdict` schemas and `ROLE_TOOLS.featureReviewer` to `src/core/schemas.ts` (contracts/factory-tools.md § Feature reviewer). Implement both in the new `src/core/tools/featureReviewer.ts`, and register them in `src/core/tools/index.ts`.
- [ ] T017 [US1] Extend `src/core/tools/supervisor.ts`:
  - `plan_packages` accepts `fixes` (`data-model.md WorkPackage.fixes`) and lets fix packages have no tasks;
  - `briefFor` quotes the findings of a fix package;
  - `decide` accepts `findingIds` (`data-model.md Decision.findingIds`);
  - `finish_run` is gated on `featureReview.due` or `unresolved` (contracts/factory-tools.md § Supervisor);
  - `status_report` adds `featureReview`.

  Set `resolvedBy` when a fix package is planned or a decision is made (`data-model.md FeatureFinding.resolvedBy`).
- [ ] T018 [US1] Extend `endStatus` and `generatedSections` in `src/core/report.ts` (from 002) until T011 passes: residual majors make the run `ended_incomplete`, and the Feature review, Release notes and Standards documents sections are added (contracts/run-folder.md).
- [ ] T019 [US1] Add the optional `releaseNotes` to the `handoff_to_review` schema in `src/core/schemas.ts` and its handler in `src/core/tools/implementor.ts`, stored as `Attempt.releaseNotes` (`data-model.md Handoff`).
- [ ] T020 [P] [US1] Write `prompts/feature-review.md`: the FR-004 checklist, the major and minor rules, locations as `path[:line]`, release notes, the verdict format, and "do not modify files". Make `resolvePrompt` in `src/core/config.ts` build the feature reviewer's prompt as `reviewer.md` followed by `feature-review.md`, each one overridable per project.
- [ ] T021 [P] [US1] Update `prompts/supervisor.md`:
  - after a feature review, resolve every finding with a fix package (`fixes`) or `decide` with `findingIds`;
  - `finish_run` only when the core allows it.
- [ ] T022 [P] [US1] Add `featureReviews` to the dashboard snapshot in `src/core/dashboard.ts`, and a Feature review panel to `src/dashboard/index.html` (contracts/dashboard.md). Add the round line to `factory status` in `src/cli.ts`.

**Checkpoint**: US1 is complete; T009–T012 pass.

---

## Phase 4: User Story 2 - Verification needs are known before work starts (Priority: P1)

**Goal**: Every success criterion and acceptance scenario has a verification entry at planning. Gaps are visible immediately and decided before dependent packages start. Briefs carry the entries and the environment text.

**Independent Test**: With `verification` set to "no browser", a plan without full verification entries is rejected, naming the missing ids. A plan with gaps is accepted, and the gaps are in the snapshot. `start_attempt` for a dependent package is rejected until `decide` settles its gaps, and its brief then shows the entry and the decision (spec US2, SC-002).

### Tests for User Story 2 (write first, must fail)

- [ ] T023 [P] [US2] Add to `tests/unit/supervisor-tools.test.ts`:
  - `plan_packages` rejects missing, duplicate and unknown-method verification entries, naming each, and gaps outside `needs` (`data-model.md VerificationEntry.requirementId`, `VerificationEntry.method`, `VerificationEntry.gaps`);
  - out-of-scope requirements need no entry;
  - `start_attempt` is rejected with `allowedNext: ["decide"]` while an assigned requirement has undecided gaps;
  - `decide` with `gapRequirementIds` sets `gapDecisionId` (`data-model.md VerificationEntry.gapDecisionId`, `Decision.gapRequirementIds`), and rejects ids without gaps;
  - the package brief contains a Verification section with the entry and the decision.
- [ ] T024 [P] [US2] Extend `tests/integration/thorough-verification.test.ts`: gaps appear in `buildSnapshot` immediately after `plan_packages`, before any `start_attempt`.

### Implementation for User Story 2

- [ ] T025 [US2] Extend the `plan_packages` schema (`src/core/schemas.ts`) and handler (`src/core/tools/supervisor.ts`) with `verification` per contracts/factory-tools.md (`data-model.md VerificationEntry.requirementId`, `VerificationEntry.method`, `VerificationEntry.needs`, `VerificationEntry.gaps`), stored in `run.verification`. A re-plan may change entries that have no `gapDecisionId`.
- [ ] T026 [US2] Gate `start_attempt` in `src/core/tools/supervisor.ts` on gap decisions (`data-model.md VerificationEntry.gapDecisionId`), and extend `decide` with `gapRequirementIds` (`data-model.md Decision.gapRequirementIds`).
- [ ] T027 [US2] Add the Verification section to `briefFor` in `src/core/tools/supervisor.ts` (contracts/factory-tools.md § Briefs), and `verificationGaps` to `status_report` in `src/core/watchdog.ts`.
- [ ] T028 [P] [US2] Add `verification` to the dashboard snapshot in `src/core/dashboard.ts`, and a Verification gaps panel to `src/dashboard/index.html` (undecided first). Add the Verification gaps section to `src/core/report.ts`, and the gap line to `factory status` in `src/cli.ts`.
- [ ] T029 [P] [US2] Update `prompts/supervisor.md`:
  - write a verification entry for every SC and scenario, using the verification environment text;
  - flag as a gap every need it doesn't cover;
  - decide each gap (verify partially, use a substitute, or mark not verifiable with a reason) before starting dependent packages.

**Checkpoint**: US1 and US2 work on their own and together.

---

## Phase 5: User Story 3 - Reviewers and Acceptors look where defects hide (Priority: P2)

**Goal**: Reviewers get the changed files with unplanned ones marked, and can't approve without addressing each. The default Reviewer and Acceptor instructions carry the FR-030/FR-031 checks. Standards documents are listed in every brief.

**Independent Test**: In a scripted run, the Implementor commits a file no task names. The handoff lists it as unplanned. An `approve` that doesn't address it is rejected, naming it. It succeeds with a justification or a finding naming the file. Every brief lists `AGENTS.md` under Standards documents (spec US3, SC-003).

### Tests for User Story 3 (write first, must fail)

- [ ] T030 [P] [US3] Write `tests/unit/files.test.ts`:
  - `pathsIn(text)` extracts backticked tokens and tokens containing `/` or ending in a file extension;
  - `markChanged(changed, namedPaths)` marks a file planned when it is named exactly or lies under a named folder;
  - with no named paths, files carry no marks;
  - fix packages use their findings' `locations`, with `:line` stripped.
- [ ] T031 [P] [US3] Add to `tests/unit/tools.test.ts`:
  - `review_verdict` `approve` is rejected, naming each unplanned file that is neither in `unplannedFiles` with a non-empty justification nor named in a finding's text;
  - `changes` verdicts are not gated;
  - `package_status` returns `changedFiles`.
- [ ] T032 [P] [US3] Extend `tests/integration/thorough-verification.test.ts` with the `notes/scratch.txt` scenario (quickstart §5), and assert the Standards documents section in a package brief.

### Implementation for User Story 3

- [ ] T033 [US3] Implement `src/core/files.ts` (`pathsIn`, `markChanged`) until T030 passes (research.md R7).
- [ ] T034 [US3] In `src/core/tools/implementor.ts`, compute `changedFiles` with `git.changedFiles` and `files.markChanged` when the handoff is routed, and append it to the Reviewer's message. Return it from `package_status` in `src/core/tools/common.ts`.
- [ ] T035 [US3] Add `unplannedFiles` to the `review_verdict` schema in `src/core/schemas.ts`, and the approval gate to `src/core/tools/reviewer.ts` (contracts/factory-tools.md § Reviewer), until T031 passes.
- [ ] T036 [P] [US3] Rewrite the checks section of `prompts/reviewer.md` per spec FR-030, correctness first and style last:
  - would each test fail if the code were wrong;
  - do test doubles behave like what they replace;
  - partial failure of multi-step operations;
  - data rules enforced by the store and tested against it;
  - skipped tests count as not run, and new skipped tests are major;
  - every unplanned file is justified or is a finding;
  - the standards documents are followed.
- [ ] T037 [P] [US3] Update `prompts/acceptor.md` per spec FR-031: report what you couldn't exercise as not verifiable with the reason, never as met; include skipped-test counts in the evidence.

**Checkpoint**: All three stories work on their own and together.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [ ] T038 [P] Add the `standards` check (a missing configured path is a `✗` naming it) and the `verification` note to `factory doctor` in `src/cli.ts` (contracts/config.md), with a test in `tests/unit/cli.test.ts` (or the existing doctor test).
- [ ] T039 [P] Update `README.md` and `docs/first-start.md`: the feature review, the `verification`/`standards`/`maxFeatureReviewRounds` config, the new prompt file, and reading the new report sections.
- [ ] T040 Run `npm test` and `npm run typecheck`; all pass (quickstart §1).
- [ ] T041 Run quickstart §2–§6 live on a sample repo with a cheap model, and record the results in `specs/003-thorough-verification/quickstart.md` § Results (the smoke run is required: prompts and agent-facing tools changed).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Prerequisite**: 002-verifiable-delivery implemented (`decide`, `report.ts`, the ledger, `ended_incomplete`).
- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup. Blocks all stories.
- **US1 (Phase 3)**: after Foundational.
- **US2 (Phase 4)**: after Foundational. It shares `src/core/tools/supervisor.ts` and `schemas.ts` with US1, so those tasks run in sequence across stories, but the stories don't depend on each other's behaviour.
- **US3 (Phase 5)**: after Foundational. Independent of US1/US2, except for shared files.
- **Polish (Phase 6)**: after all stories.

### Shared files (sequential)

- `src/core/tools/supervisor.ts`: T007, T017, T025, T026, T027.
- `src/core/schemas.ts`: T016, T019, T025, T035.
- `src/core/report.ts`: T018, T028.
- `prompts/supervisor.md`: T021, T029.
- `src/cli.ts`: T004, T022, T028, T038.

### Parallel Opportunities

- Foundational: T003 ‖ T005 ‖ T006 (T004 after T003; T007 after T004).
- US1 tests: T009 ‖ T010 ‖ T011 ‖ T012. Then T020 ‖ T021 ‖ T022 alongside the core work.
- US2 tests: T023 ‖ T024. Then T028 ‖ T029.
- US3 tests: T030 ‖ T031 ‖ T032. Then T036 ‖ T037. US3 can run in parallel with US2 if separate people own the shared files.

## Parallel Example: User Story 3

```text
Task: "T030 file marking unit tests in tests/unit/files.test.ts"
Task: "T031 review_verdict unplanned-file tests in tests/unit/tools.test.ts"
Task: "T036 Reviewer checks in prompts/reviewer.md"
Task: "T037 Acceptor rules in prompts/acceptor.md"
```

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phases 1–2.
2. Phase 3 (US1): the feature review catches the cross-package defects that no package review can see.
3. Stop and validate with quickstart §2–§3.

### Incremental Delivery

1. US1 → feature review and fix packages.
2. US2 → verification plan and gaps up front.
3. US3 → unplanned files and sharper prompts. The prompt parts (T036, T037) are cheap and can land early.
4. Polish, then the live smoke run (required before merge).
