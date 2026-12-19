---
description: "Task list for 002-verifiable-delivery"
---

# Tasks: Verifiable Delivery

**Input**: Design documents from `specs/002-verifiable-delivery/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (deltas to 001), quickstart.md

**Tests**: Required by the constitution (Principle V: core logic covered by `node:test` against FakeHost; a rule without a test is not done). Test tasks come first in each story and must fail before the implementation.

**Organization**: Tasks are grouped by user story so each story can be implemented and tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: The user story this task belongs to (US1, US2, US3)
- Paths are repository-relative. Constrained fields cite `data-model.md` as `Entity.field`.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Fixtures the new tests need.

- [X] T001 [P] Add a `contracts/` folder with two small contract files (`cli.md`, `http.md`, each starting with a `# ` heading) to `tests/fixtures/sample-001/`, and add one multi-line requirement with an indented sub-bullet (`- **FR-004**: …` followed by `  - …`) to `tests/fixtures/sample-001/spec.md`. Update `scripts/make-sample-repo.sh` only if it does not already copy the whole fixture folder.
- [X] T002 [P] Add `tests/fixtures/spec-duplicate-id.md` (two `- **FR-002**:` items) and `tests/fixtures/spec-no-ids.md` (a spec with prose only), used by the parser tests.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Types, the spec parser, the ledger file and the run-start extraction that every story builds on.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 Extend `src/core/types.ts` per data-model.md:
  - add the types `Requirement` (`data-model.md Requirement.id`, `Requirement.kind`), `LedgerEntry` (`data-model.md LedgerEntry.status`, `LedgerEntry.role`) and `Decision` (`data-model.md Decision.state`, `Decision.id`);
  - add `ended_incomplete` to `RunStatus` (`data-model.md Run.status`);
  - add `Run.requirements`, `Run.outOfScope`, `Run.decisions` and `Run.specHash` (`data-model.md Run.outOfScope`, `Run.specHash`), `WorkPackage.requirementIds` (`data-model.md WorkPackage.requirementIds`), and `Task.openReason` and `Task.decisionId` (`data-model.md Task.openReason`, `Task.decisionId`). Make all new `Run`/`WorkPackage`/`Task` fields optional so older `state.json` files still type-check when loaded.
- [X] T004 [P] Write `tests/unit/spec.test.ts` (must fail first). It covers:
  - FR and SC items with their exact text, including an indented continuation line (fixture from T001);
  - `USN-ASk` ids for numbered `**Given**` items under `### User Story N`, including a scenario without `**When**`;
  - one `contracts/<file>` requirement per contract file, with its first heading as the text;
  - a duplicate id that throws, naming the id (fixture from T002);
  - an empty result for `tests/fixtures/spec-no-ids.md`.
- [X] T005 Implement `extractRequirements(featureDirAbs): Requirement[]` in `src/core/spec.ts` per research.md R1 (`data-model.md Requirement.id`, `Requirement.kind`, `Requirement.text`, `Requirement.story`) until T004 passes. Line-based, no dependency.
- [X] T006 [P] Add `ledger: join(dir, "ledger.jsonl")` to `runPaths` in `src/core/store.ts` (contracts/run-folder.md). Make loading `state.json` default the missing `requirements`, `outOfScope` and `decisions` to `[]` (research.md R9).
- [X] T007 Extend `startRun` in `src/core/run.ts` (depends on T005, T006). On a new run it:
  - snapshots `extractRequirements` into `run.requirements`;
  - sets `run.specHash` to the SHA-256 of `spec.md` (`data-model.md Run.specHash`);
  - lets a duplicate id fail the start (contracts/cli.md);
  - on an empty result, writes the `core.warning` action and prints `warning: no requirement identifiers in <feature>/spec.md`.

  A resumed run keeps its stored snapshot.
- [X] T008 Add a resume test to `tests/integration/resume.test.ts`: a `state.json` without the new fields resumes, and reads as empty requirements and decisions (research.md R9). Add a start test: a duplicate id fails before any T3 call.

**Checkpoint**: Requirements are extracted and persisted; existing tests still pass.

---

## Phase 3: User Story 1 - Every requirement is answered for with evidence (Priority: P1) 🎯 MVP

**Goal**: Every requirement is assigned to a package, quoted in its brief, and answered by the Reviewer and Acceptor with evidence. Unanswered or not-met requirements never pass.

**Independent Test**: Run a sample feature with scripted agents. Plans that leave a requirement unassigned, reviews and completions with a missing entry, and completions with a `not_met` entry are all refused. A complete report is accepted, and the ledger shows each requirement with its status and evidence (spec US1).

### Tests for User Story 1 (write first, must fail)

- [X] T009 [P] [US1] Write `tests/unit/ledger.test.ts` covering `validateReport`:
  - a missing entry, an unassigned id, `met` with evidence under 10 non-whitespace characters, and `not_met`/`not_verifiable` without a reason are each rejected and named (`data-model.md LedgerEntry.evidence`, `LedgerEntry.reason`, `LedgerEntry.requirementId`);
  - waived ids are not required.

  Also cover `requirementStatus` across several packages, per the data-model derivation table (`met` only when every package reports met; `not_verifiable`; `pending`; `out_of_scope`; `waived`).
- [X] T010 [P] [US1] Add to `tests/unit/supervisor-tools.test.ts`:
  - `plan_packages` is rejected naming an unassigned requirement, an unknown requirement id, and an out-of-scope entry without a reason (`data-model.md Run.outOfScope`);
  - a requirement may be assigned to two packages (`data-model.md WorkPackage.requirementIds`);
  - the brief built for a package contains each assigned requirement's exact text.
- [X] T011 [P] [US1] Add to `tests/unit/machine.test.ts` and `tests/unit/tools.test.ts`:
  - `review_verdict` with a `not_met` entry routes back to the Implementor with a major finding `[REQ <id>] <reason>`, even when the verdict was `approve`;
  - an incomplete report is rejected without changing state;
  - accepted reports append one `ledger.jsonl` line per entry, with role, package and attempt.
- [X] T012 [P] [US1] Write `tests/integration/verifiable-delivery.test.ts` (FakeHost, temporary repo, scripted agents): plan with requirements → review with a full report → completion with one `not_verifiable` entry → merged. The ledger holds both roles' entries, and the snapshot's `requirements` shows `not_verifiable` for that id.

### Implementation for User Story 1

- [X] T013 [US1] Implement `src/core/ledger.ts` until T009 passes:
  - `validateReport(run, wp, entries)` returns the list of problems, or the normalised entries (`data-model.md LedgerEntry.status`, `LedgerEntry.evidence`, `LedgerEntry.reason`);
  - `appendLedger(paths, entries)` and `readLedger(paths)`;
  - `requirementStatus(run, ledger)` implements the data-model derivation, with waivers read from `data-model.md Decision.waiveRequirements`.
- [X] T014 [US1] Extend the `plan_packages` schema in `src/core/schemas.ts` and the handler in `src/core/tools/supervisor.ts` with per-package `requirementIds` and top-level `outOfScope` (contracts/factory-tools.md § Supervisor; `data-model.md WorkPackage.requirementIds`, `Run.outOfScope`). Reject unknown and unassigned ids, naming each, and keep the assignments of packages that already started.
- [X] T015 [US1] Extend `briefFor` in `src/core/tools/supervisor.ts` with a "Requirements" section: the id and exact text of each assigned requirement, and the file path for `contracts/` ones (contracts/factory-tools.md § Brief).
- [X] T016 [US1] Extend `review_verdict` (schema in `src/core/schemas.ts`, handler in `src/core/tools/reviewer.ts`, and `reviewVerdict` in `src/core/machine.ts`) with the `requirements` parameter:
  - validate it through `ledger.validateReport`;
  - turn each `not_met` entry into a major finding `[REQ <id>] <reason>` before the existing verdict rules;
  - append accepted entries to `ledger.jsonl` as an effect.
- [X] T017 [US1] Extend `complete_package` (schema in `src/core/schemas.ts`, handler in `src/core/tools/acceptor.ts`) with `requirements`:
  - validate before any merge;
  - reject `not_met` with `allowedNext: ["acceptance_verdict", "request_decision"]`;
  - append the entries on success.
- [X] T018 [P] [US1] Add `requirements` (id, kind, text, status, packages, latest entry) to `buildSnapshot` in `src/core/dashboard.ts`, and a Requirements table plus a "Not verified" list to `src/dashboard/index.html` (contracts/dashboard.md).
- [X] T019 [P] [US1] Update the prompts:
  - `prompts/supervisor.md`: assign every requirement or mark it out of scope with a reason;
  - `prompts/reviewer.md` and `prompts/acceptor.md`: report every requirement in the brief as met with evidence, not met, or not verifiable with a reason; never claim met for something not exercised.

**Checkpoint**: US1 is complete and testable on its own (T009–T012 pass). Runs show a full requirements ledger.

---

## Phase 4: User Story 2 - Only finished tasks are ticked (Priority: P1)

**Goal**: Completion reports every task as done or not done. Only done tasks are ticked. A run with open, waived or unverified items ends `ended_incomplete` with exit 3.

**Independent Test**: Complete a package reporting one task done and one not done, with a Supervisor decision (seeded in state) allowing it to stay open. Only the first is ticked, the report lists the second, and the run ends `ended_incomplete` with exit 3 (spec US2).

### Tests for User Story 2 (write first, must fail)

- [X] T020 [P] [US2] Add to `tests/integration/merge-safety.test.ts`:
  - `complete_package` with a task missing from `tasks` is rejected, naming it;
  - a not-done task without a reason, or without a decided Decision listing it in `allowOpenTasks`, is rejected (`data-model.md Decision.allowOpenTasks`);
  - with such a decision, the merge ticks only the done tasks in tasks.md on the base branch, and `state.json` records `openReason` and `decisionId` for the open one (`data-model.md Task.openReason`, `Task.decisionId`).
- [X] T021 [P] [US2] Write `tests/unit/report.test.ts`. The end status is `finished`, `ended_incomplete` or `ended_parked` per the data-model "run end status" table, one case for each reason. The generated sections appear in the order of contracts/run-folder.md, are omitted when empty, and the "Spec changed" note appears only when the hash differs.
- [X] T022 [P] [US2] Extend `tests/unit/run-each.test.ts`: a queue continues after `ended_incomplete` and stops after `ended_parked`, and its exit code is the most severe one (1 > 2 > 3 > 0; research.md R8).

### Implementation for User Story 2

- [X] T023 [US2] Extend `complete_package` (schema and `src/core/tools/acceptor.ts`) with the required `tasks: [{id, done, reason?}]` report. Validate it per contracts/factory-tools.md § Acceptor, pass only done ids to `mergeIntoBase`, set `done` only for those, and record `openReason`/`decisionId` on the open ones (`data-model.md Task.done`, `Task.openReason`, `Task.decisionId`). The result adds `{ticked, open}`.
- [X] T024 [US2] Change `verify_package` in `src/core/tools/supervisor.ts`: done tasks must be ticked on the base branch, and open ones must not be (contracts/factory-tools.md § Supervisor).
- [X] T025 [US2] Implement `src/core/report.ts` until T021 passes:
  - `endStatus(run, ledger)` per data-model "run end status" (`data-model.md Run.status`);
  - `generatedSections(run, ledger, specHashNow)`, producing Outcome, Requirements, Not verified, Open tasks, Decisions made by the Supervisor, Open decision requests and Spec changed, per contracts/run-folder.md.
- [X] T026 [US2] Change `finish_run` in `src/core/tools/supervisor.ts` to use `report.endStatus` instead of its own status logic, and to write `report.md` as the Supervisor's narrative followed by `report.generatedSections`.
- [X] T027 [US2] Change `src/cli.ts`:
  - exit 3 for `ended_incomplete`, in `run` and in `runEach` in `src/core/run.ts` (queue continues after incomplete; severity order per research.md R8);
  - the final `Run <id> ended_incomplete (…)` line with counts;
  - `status` lines for requirements, open tasks and decisions (contracts/cli.md).
- [X] T028 [P] [US2] Add `openTasks` to the dashboard snapshot and page (`src/core/dashboard.ts`, `src/dashboard/index.html`; contracts/dashboard.md).
- [X] T029 [P] [US2] Update `prompts/acceptor.md`: report every task as done or not done; a task whose stated condition (threshold, platform) was not met is not done; ask for a decision instead of accepting it.

**Checkpoint**: US1 and US2 both work on their own. tasks.md reflects reality, and incomplete runs say so.

---

## Phase 5: User Story 3 - Product questions are decided openly and reported (Priority: P2)

**Goal**: Agents raise product questions, and the Supervisor decides every one with recorded reasoning (waivers and open tasks included). Decisions reach the agents and appear on the dashboard and in the report. No run waits for the user.

**Independent Test**: An agent raises a request about an unreachable target. The Supervisor decides it, waiving the requirement. The decision is on the board, delivered to the agent, shown on the dashboard and in the report, the requirement shows as `waived`, and the run ends `ended_incomplete` (spec US3).

### Tests for User Story 3 (write first, must fail)

- [X] T030 [P] [US3] Add to `tests/unit/tools.test.ts`:
  - `request_decision` creates an open Decision with id `D001` (`data-model.md Decision.id`, `Decision.state`), posts a `decision` board entry, logs `core.decision_requested` and wakes the Supervisor;
  - the same question repeated for the same package returns the existing id with `duplicateOf` (`data-model.md Decision.duplicateOf`).
- [X] T031 [P] [US3] Add to `tests/unit/supervisor-tools.test.ts`:
  - `decide` needs `reasoning` (`data-model.md Decision.reasoning`);
  - it rejects waivers of requirements not assigned to the package and open tasks of other packages (`data-model.md Decision.waiveRequirements`, `Decision.allowOpenTasks`);
  - it is rejected for non-Supervisor roles;
  - it delivers to the asking agent, or, when that agent has ended, the next agent's brief contains the decision;
  - `status_report` lists open requests with their age.
- [X] T032 [P] [US3] Extend `tests/integration/verifiable-delivery.test.ts` with the US3 path: the Reviewer reports `not_met`, the Implementor raises a request, the Supervisor waives the requirement, the review then passes without that entry, the package merges, and the run ends `ended_incomplete` with the decision in `report.md`.

### Implementation for User Story 3

- [X] T033 [US3] Add the `request_decision` schema (all roles) to `src/core/schemas.ts` and its handler to `src/core/tools/common.ts`, per contracts/factory-tools.md § All roles: record the Decision in `run.decisions` (`data-model.md Decision.id`, `Decision.state`, `Decision.duplicateOf`), and emit the board, action-log and wake effects.
- [X] T034 [US3] Add the `decide` schema (Supervisor only) to `src/core/schemas.ts` and its handler to `src/core/tools/supervisor.ts`, per contracts/factory-tools.md § Supervisor:
  - validate the scope of waivers and open tasks (`data-model.md Decision.waiveRequirements`, `Decision.allowOpenTasks`, `Decision.reasoning`);
  - set the state to `decided`;
  - emit the board effect and a `decision` message routed to the asking role on the package.

  Add `decision` to `MessageKind` in `src/core/types.ts`.
- [X] T035 [US3] Extend `briefFor` in `src/core/tools/supervisor.ts` with a "Decisions" section listing every decided Decision on the package (contracts/factory-tools.md § Brief).
- [X] T036 [US3] Make the required requirement set in `ledger.validateReport` (`src/core/ledger.ts`) exclude waived ids, and make the open-task check in `src/core/tools/acceptor.ts` accept any decided Decision's `allowOpenTasks`. Both are done already if T013/T023 read decisions; verify with T032.
- [X] T037 [P] [US3] Add `openDecisions` to the status report in `src/core/watchdog.ts` (`buildStatusReport`), and `decisions` to the dashboard snapshot and page (`src/core/dashboard.ts`, `src/dashboard/index.html`; contracts/dashboard.md).
- [X] T038 [P] [US3] Update the prompts:
  - `prompts/supervisor.md`: decide every request promptly, opinionated choices allowed, always with reasoning; waive or leave tasks open only through `decide`; every decision is reported to the user;
  - `prompts/implementor.md`, `prompts/reviewer.md`, `prompts/acceptor.md`: use `request_decision` for product or spec questions instead of deciding alone.

**Checkpoint**: All three stories work on their own and together.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [X] T039 [P] Update `README.md` (exit code 3, ledger, decisions, reading `report.md`) and `docs/first-start.md` (what `ended_incomplete` means and where to look).
- [X] T040 [P] Update [001 quickstart](../001-agent-software-factory/quickstart.md) §5: for `specs/002-word-count`, the Supervisor may now waive instead of park, so either `ended_parked` (exit 2) or `ended_incomplete` (exit 3) with the decision in the report is a pass.
- [X] T041 Run `npm test` and `npm run typecheck`; all pass (quickstart §1).
- [X] T042 Run quickstart §2–§6 live on a sample repo with a cheap model, and record the results in `specs/002-verifiable-delivery/quickstart.md` § Results (constitution: the smoke run is required because role prompts and agent-facing tools changed).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none.
- **Foundational (Phase 2)**: after Setup. Blocks all stories (types, parser, ledger path, extraction at start).
- **US1 (Phase 3)**: after Foundational.
- **US2 (Phase 4)**: after Foundational. Its tests seed decisions directly in state, so it does not need US3. T026 reads the ledger, so for its "Not verified" part it needs T013 from US1.
- **US3 (Phase 5)**: after Foundational. T036 refines files touched in US1 (T013) and US2 (T023), so run it after those.
- **Polish (Phase 6)**: after all stories.

### Within Each Story

- Tests first (they must fail), then implementation.
- Schemas before handlers. The same file means sequential: `src/core/tools/supervisor.ts` is touched by T014, T015, T024, T026, T034 and T035; `src/core/tools/acceptor.ts` by T017, T023 and T036; `src/core/schemas.ts` by T014, T016, T017, T023, T033 and T034.

### Parallel Opportunities

- Setup: T001 ‖ T002.
- Foundational: T004 ‖ T006 (T005 after T004; T007 after T005 and T006).
- US1 tests: T009 ‖ T010 ‖ T011 ‖ T012. Then T018 ‖ T019 alongside the handler work.
- US2 tests: T020 ‖ T021 ‖ T022. Then T028 ‖ T029.
- US3 tests: T030 ‖ T031 ‖ T032. Then T037 ‖ T038.

## Parallel Example: User Story 1

```text
Task: "T009 ledger unit tests in tests/unit/ledger.test.ts"
Task: "T010 plan_packages requirement tests in tests/unit/supervisor-tools.test.ts"
Task: "T011 review_verdict requirement tests in tests/unit/machine.test.ts + tools.test.ts"
Task: "T012 integration test in tests/integration/verifiable-delivery.test.ts"
```

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Phases 1–2.
2. Phase 3 (US1): the requirements ledger alone already catches the largest class of defects from the review.
3. Stop and validate with quickstart §2.

### Incremental Delivery

1. US1 → requirement traceability.
2. US2 → honest tasks.md and the incomplete status. Merge together with US1 if possible, since `finish_run` becomes truthful only with both.
3. US3 → decisions, which turn "can't meet" from a dead end into a recorded waiver.
4. Polish, then the live smoke run (required before merge: prompts and tools changed).
