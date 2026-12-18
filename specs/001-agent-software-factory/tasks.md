---
description: "Task list for the Agent Software Factory"
---

# Tasks: Agent Software Factory

**Input**: Design documents from `specs/001-agent-software-factory/`.

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md.

**Tests**: Included. Constitution Principle V makes them mandatory: the core logic is tested with `node:test` against `FakeHost`, temporary git repos and a fake clock. Write each story's tests first and watch them fail before implementing.

**Organization**: Tasks are grouped by user story. Paths are relative to the repository root (single project, plan.md § Project Structure).

**Conventions for every task**:
- TypeScript with erasable syntax only: no `enum`, `namespace` or parameter properties.
- Node built-ins first.
- Run tests with `node --test`.
- Citations like `data-model.md WorkPackage.state` point at the canonical field definitions.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies on incomplete tasks).
- **[Story]**: the user story (US1–US7) from spec.md.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization.

- [X] T001 Create `package.json` with:
  - `"type": "module"`;
  - `"bin": { "factory": "src/cli.ts" }`;
  - `"engines": { "node": ">=22.19" }`;
  - scripts `test` (`node --test tests/unit tests/integration`) and `typecheck` (`tsc --noEmit`);
  - dependency `@modelcontextprotocol/sdk`;
  - devDependencies `typescript` and `@types/node` (plan.md § Complexity Tracking).
- [X] T002 [P] Create `tsconfig.json`:
  - `strict`, `noEmit`, `erasableSyntaxOnly`, `allowImportingTsExtensions`;
  - `module`/`moduleResolution` `nodenext`;
  - includes `src` and `tests`.
- [X] T003 [P] Create `.gitignore` (`node_modules/`, `.factory/`) and `AGENTS.md`. AGENTS.md records the repository conventions: erasable TypeScript, Node built-ins first, `node:test`, and the constitution principles as a checklist for agents.
- [X] T004 [P] Create the test helpers in `tests/helpers/clock.ts` and `tests/helpers/git.ts`:
  - `tests/helpers/clock.ts`: a controllable fake clock with `now()`, `advance(ms)` and timers;
  - `tests/helpers/git.ts`: creates a temporary git repo with a base branch, a speckit feature folder copied from `tests/fixtures/`, and a commit helper.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Types, persistence, parsing, the state machine, and the host/extension plumbing that every story needs.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T005 [P] Define every entity type in `src/core/types.ts` exactly as specified in data-model.md: Run, Task, WorkPackage, Attempt, Finding, Agent, Message, BoardEntry, SupervisorAction, Config. Use string-literal unions for every enumerated field:
  - `data-model.md Run.status`, `WorkPackage.state`;
  - `Attempt.mode`, `Attempt.phase`, `Attempt.outcome`;
  - `Finding.severity`;
  - `Agent.role`, `Agent.state`;
  - `Message.kind`, `Message.delivery`;
  - `BoardEntry.kind`.
- [X] T006 [P] Implement the run-folder store in `src/core/store.ts` per contracts/run-folder.md:
  - folder layout, written atomically: tmp, fsync, rename;
  - `state.json` read/write;
  - append-only `actions.jsonl`/`messages.jsonl`;
  - board creation (header + brief) and appending entries in the documented format (`data-model.md BoardEntry.kind`);
  - a read-only loader for `factory status` and the dashboard.

  Add `tests/unit/store.test.ts`: atomic write survives a simulated crash mid-write; boards append in order.
- [X] T007 [P] Implement the tasks.md parser and check-off in `src/core/tasks.ts`:
  - parses `- [ ] T012 [P] [US1] text` lines under `## Phase` headings into `data-model.md Task.id`, `Task.done`, `Task.parallel`, `Task.story`, `Task.phase`, `Task.text`;
  - `checkOff(markdown, taskIds)` returns the updated markdown.

  Add `tests/unit/tasks.test.ts` using a real speckit tasks.md fixture in `tests/fixtures/tasks-sample.md`.
- [X] T008 [P] Implement config loading in `src/core/config.ts`:
  - built-in defaults for every key in `data-model.md Config` (incl. `Config.maxParallelPackages`, `Config.supervisorIntervalMinutes`, `Config.stuckThresholdMinutes`, `Config.maxReviewCycles`, `Config.maxAcceptanceRejections`, `Config.maxAttempts`, `Config.dashboardPort`, `Config.t3.providerInstance`, `Config.t3.endpoint`, `Config.t3.tokenFile`);
  - merged with `<repo>/.factory/config.json` and CLI-flag overrides (precedence per data-model.md § Config);
  - fails if `Config.defaultModel` is missing.

  Add `tests/unit/config.test.ts`.
- [X] T009 Implement the pure state machine in `src/core/machine.ts` (depends on T005). Functions take state plus an action and return the new state, or a rejection `{ error, allowedNext }`. They cover:
  - every row of the WorkPackage state transitions (`data-model.md WorkPackage.state`);
  - every row of the Attempt phase table (`data-model.md Attempt.phase`, `Attempt.reviewCycles`, `Attempt.acceptanceRejections`, `Attempt.openFindings`, `Attempt.outcome`), including the cycle-limit minor/major rule (FR-024);
  - the Agent states and the one-agent-per-(package, attempt, role) / one-Supervisor invariant (`data-model.md Agent.state`, `Attempt.agents`, `Run.supervisorAgentId`).

  No I/O.
- [X] T010 Add `tests/unit/machine.test.ts` (depends on T009). It needs one test per transition-table row, one per rejected transition (checks `allowedNext`), and one per invariant violation.
- [X] T011 [P] Define the JSON Schemas for every tool in contracts/factory-tools.md, plus a role → tool-name allowlist, in `src/core/schemas.ts`. Use plain JSON Schema objects with no dependency. The extension and the core share this file.
- [X] T012 [P] Define the `SessionHost` interface and the `HostUnavailable` error in `src/core/host.ts` per contracts/session-host.md. Implement `FakeHost` in `tests/helpers/fake-host.ts`: it records calls, assigns thread ids and links, exposes `setStatus(threadId, …)` to simulate crashes, and lets tests act as agents by calling the core API.
- [X] T013 [P] Implement git helpers in `src/core/git.ts`:
  - `ensureExcluded(repo)`: adds `.factory/` to `.git/info/exclude`;
  - `addWorktree`: path and branch naming per `data-model.md Attempt.worktreePath` and `Attempt.branch`;
  - `removeWorktree`;
  - `deleteBranch`;
  - `headSha`;
  - `isClean`;
  - `diffStat`/`log` for inspection.

  Add `tests/unit/git.test.ts` using `tests/helpers/git.ts`.
- [X] T014 Implement the core local API in `src/core/api.ts` per contracts/core-api.md (depends on T005, T011):
  - HTTP over a Unix socket at `.factory/<run>/core.sock`;
  - `GET /v1/me`, `POST /v1/events`, `POST /v1/tools/<name>`;
  - auth via `X-Factory-Thread`, with 403 for unknown or terminated threads;
  - writes and deletes binding records under `$XDG_STATE_HOME/factory/threads/` (contracts/run-folder.md).

  Add `tests/unit/api.test.ts`.
- [X] T015 Implement the pi extension in `src/extension/index.ts` (depends on T011, T014):
  1. Read `T3CODE_THREAD_ID`.
  2. Lazily resolve the binding record and call `/v1/me` on the first `before_agent_start`. Append `systemPrompt` and apply `pi.setActiveTools(tools)`.
  3. Register all factory tools from `src/core/schemas.ts`, forwarding each to `/v1/tools/<name>`.
  4. Forward the pi events listed in contracts/core-api.md to `/v1/events`.
  5. In the `tool_call` hook, block the tools listed in contracts/factory-tools.md § Blocked (Supervisor: `write`/`edit`/`bash`; all roles: T3 top-level thread tools).
  6. When there is no binding or the core is unreachable, run as a plain pi session (no factory tools, no role prompt).
- [X] T016 Implement message routing in `src/core/router.ts` (depends on T006, T009, T012):
  - resolves the recipient role of the same package attempt;
  - launches the recipient on demand via `SessionHost.launch` when it's absent; otherwise `SessionHost.send`;
  - records every message with `data-model.md Message.kind`, `Message.delivery`, `Message.from` and `Message.to` in `messages.jsonl`, with `data-model.md Message.rejectReason` set on rejected deliveries;
  - never delivers to terminated agents (spec Edge Cases).

  Add `tests/unit/router.test.ts`.

**Checkpoint**: The foundation is ready. The state machine is tested, the extension can bind to the core, and messages can be routed against `FakeHost`.

---

## Phase 3: User Story 1 — Deliver a feature end-to-end through the agent pipeline (Priority: P1) 🎯 MVP

**Goal**: `factory run <feature-dir>` delivers all work packages, one at a time, through Implementor → Reviewer → Acceptor → merge, with boards, logs and a final report.

**Independent Test**: Use the sample repo (quickstart §2 with `--max-parallel 1`). Every tasks.md item ends up checked on the base branch, there is one `factory: merge WPxx` commit per package, `verify_package` passes for each, and `report.md` exists.

### Tests for User Story 1 ⚠️ (write first, must fail)

- [X] T017 [P] [US1] Integration test in `tests/integration/pipeline.test.ts`, using `FakeHost`, a temporary repo and scripted agents that call `/v1/tools/*`:
  1. The Supervisor plans 2 packages.
  2. For each package: implementor handoff → reviewer "changes" with a minor finding → fix → approve → acceptor `sync_with_base` → `complete_package`.

  It asserts the merge commits on base, the checked tasks, the board entries, the `messages.jsonl` entries, and the run status `finished`.
- [X] T018 [P] [US1] Integration test in `tests/integration/merge-safety.test.ts`:
  - each of the four merge preconditions from data-model.md is rejected with its reason;
  - a dirty user checkout pauses merging and notifies the Supervisor;
  - the R9 rules on `data-model.md Attempt.reviewedSha` / `Attempt.acceptedSha` (a conflict-free base merge keeps the review approval; any other commit voids it);
  - a `sync_with_base` conflict clears both approvals and sends the package back to `implementing`.

### Implementation for User Story 1

- [X] T019 [US1] Implement tool dispatch in `src/core/tools/index.ts`. It resolves the calling agent from the thread id (`data-model.md Agent.id`), checks the tool against the role allowlist in `src/core/schemas.ts`, validates the parameters, runs the handler, and returns `{ ok:false, error, allowedNext }` on rejection, without changing state.
- [X] T020 [P] [US1] Implement `board_read`, `board_post` and `package_status` in `src/core/tools/common.ts` (contracts/factory-tools.md § All package roles; `data-model.md WorkPackage.amendments`).
- [X] T021 [P] [US1] Implement `handoff_to_review` in `src/core/tools/implementor.ts`. It requires phase `implementing` and a clean worktree, writes the board handoff, moves the phase to `reviewing` via `machine.ts`, and routes the summary to the Reviewer (spawned on demand).
- [X] T022 [P] [US1] Implement `review_verdict` in `src/core/tools/reviewer.ts`:
  - increments `data-model.md Attempt.reviewCycles`;
  - records `data-model.md Finding.severity`, `Finding.text` and `Finding.location` per finding on the board;
  - on approve, sets `data-model.md Attempt.reviewedSha` and routes to the Acceptor;
  - on changes, routes the findings to the Implementor;
  - applies the cycle-limit rule (residual minors → approval; a major → attempt failed and the Supervisor woken).
- [X] T023 [US1] Implement `syncWithBase` and `mergeIntoBase` in `src/core/git.ts` (depends on T013):
  - `syncWithBase` merges the base branch into the attempt branch and aborts on conflicts, returning the conflicting paths;
  - `mergeIntoBase` runs inside a process-wide merge lock: it checks the four preconditions (`data-model.md Attempt.acceptedSha`, `Attempt.reviewedSha`, `Run.baseBranch`), does `git merge --no-ff --no-commit` in the user's checkout, checks the package's tasks off in tasks.md via `src/core/tasks.ts`, and commits `factory: merge WPxx (Tfirst–Tlast)`.
- [X] T024 [US1] Implement `acceptance_verdict`, `sync_with_base` and `complete_package` in `src/core/tools/acceptor.ts` (depends on T023):
  - `acceptance_verdict` increments `data-model.md Attempt.acceptanceRejections` and applies the limit;
  - on a sync conflict, clears both approvals and routes the conflict to the Implementor;
  - `complete_package` requires `evidence` and `uiTesting` (`notApplicableReason` when `not_applicable`), records `acceptedSha = HEAD`, merges, sets `data-model.md WorkPackage.state` to `merged` and `Task.done`, and wakes the Supervisor.
- [X] T025 [US1] Implement `T3Host` in `src/core/host.ts` using the MCP SDK client against `Config.t3.endpoint` with a bearer token from `Config.t3.tokenFile`. It maps each method per contracts/session-host.md:
  - idle launch with `runtimeMode:"full-access"`;
  - `workspaceStrategy` `existing_worktree` for package agents, `root` for the Supervisor;
  - the per-run group (`data-model.md Run.t3`);
  - `send` with `mode:"queue"`;
  - `terminate` = interrupt, then force-stop after 30 s, then archive.

  Map connection and auth failures to `HostUnavailable`.
- [X] T026 [US1] Implement the core Supervisor tools in `src/core/tools/supervisor.ts`. Each one requires `reason` and logs to `actions.jsonl` (`data-model.md SupervisorAction.reason`).
  - `plan_packages`: every open task covered exactly once; ids per `data-model.md WorkPackage.id`; requires `data-model.md WorkPackage.brief` and `WorkPackage.groupingReason`; `data-model.md WorkPackage.taskIds`, `WorkPackage.dependsOn` must exist and be acyclic; sets `data-model.md Task.packageId` and fills `data-model.md Run.packages`; re-planning only `planned` packages.
  - `start_attempt`: mode `fresh` only in this story; creates the worktree; seeds the board with the brief; launches a new Implementor with brief + guidance; `data-model.md Attempt.n`, `Attempt.mode`, `Attempt.baseShaAtStart`, `Attempt.guidance`.
  - `inspect_package`, `list_agents`, `status_report` (basic), `verify_package` (deterministic record check, FR-055), `cleanup_package` (terminate + archive threads, remove the worktree, delete the branch only if merged; FR-058), `log_decision`.
  - `finish_run`: writes `report.md` (`data-model.md Run.reportPath`); sets `data-model.md Run.status` to `finished` or `ended_parked`.
  - Every call is logged with `data-model.md SupervisorAction.action` set to the tool name.
- [X] T027 [US1] Implement the Supervisor lifecycle in `src/core/supervisor.ts`:
  - launches the single Supervisor thread (`data-model.md Run.supervisorAgentId`) in the repo root;
  - sends the initial brief: feature dir, tasks snapshot, config limits, a pointer to `plan_packages`;
  - wakes the Supervisor immediately on package merged, attempt failed and agent crashed (FR-051), at most one pending wake message at a time.
- [X] T028 [US1] Implement the composition root in `src/core/run.ts`:
  - **new run:** validate input (FR-002: spec.md and tasks.md exist, at least one open task); derive `data-model.md Run.id` from the feature directory name and refuse a second active run for it; record `data-model.md Run.featureDir`, `Run.repoRoot`, `data-model.md Run.baseBranch` and `Run.baseShaAtStart`; snapshot `data-model.md Run.tasks`; `ensureExcluded`; `ensureProject` and create the T3 group; start the API socket; launch the Supervisor; write `core.pid`.
  - **graceful stop** (SIGINT/SIGTERM): terminate all threads, persist, set the status to `stopped`.
  - Exit code 2 when the run ends `ended_parked`.
- [X] T029 [US1] Implement `src/cli.ts` per contracts/cli.md: `run`, `status` (reads the run folder only; `--json`), `stop` (SIGTERM to `core.pid`, waits for `stopped`), and a basic `doctor` (pi on PATH; T3 reachable with the token; provider instance present with the extension in launchArgs, printing the settings snippet if missing; git repo; `.factory/` excluded).
- [X] T030 [P] [US1] Write `prompts/supervisor.md`. It covers:
  - the role and its limits (no code changes);
  - work-package grouping rules (D3: phase/user story, respect `[P]` and order, declare `dependsOn`, state `groupingReason`);
  - the start → verify → cleanup → finish loop;
  - always giving `reason`;
  - how to read status reports.
- [X] T031 [P] [US1] Write `prompts/implementor.md`. It covers:
  - work in the bound worktree;
  - read the brief, amendments and board first;
  - write code and tests, commit everything;
  - hand off only when tests pass;
  - address findings and conflicts;
  - delegate sub-agents only as T3 child threads;
  - update AGENTS.md for lasting lessons (FR-045).
- [X] T032 [P] [US1] Write `prompts/reviewer.md`. It covers:
  - review `git diff <base>...HEAD`;
  - classify each finding as major or minor, with definitions;
  - approve when only minors remain at the cycle limit;
  - use `review_verdict` only, never edit code.
- [X] T033 [P] [US1] Write `prompts/acceptor.md`. It covers:
  - verify against the spec acceptance criteria and the brief by exercising the behaviour, using browser or emulator tools from the workspace or T3 for user-facing changes;
  - record evidence;
  - the order `sync_with_base` → re-verify → `complete_package`;
  - `acceptance_verdict` for problems;
  - `not_applicable` only with a reason.
- [X] T034 [US1] Create `scripts/make-sample-repo.sh` and the fixture `tests/fixtures/sample-001/`. The script creates a throwaway git repo containing a speckit feature `specs/001-sample` (spec.md, plan.md, tasks.md). The feature needs 3 small packages: 2 independent, 1 depending on both, one of them a tiny static web page so browser acceptance is exercised.

**Checkpoint**: US1 works end to end. `npm test` passes T017/T018, and the quickstart §2 smoke run delivers the sample.

---

## Phase 4: User Story 2 — Watch every agent live (Priority: P1)

**Goal**: every agent appears live in T3 Code with its conventional title, under the run's group. Users can message any agent there, and transcripts survive termination.

**Independent Test**: Run quickstart §0 and §2. Threads appear within 30 s named `WP01 - Implementor` / `Supervisor`, titles survive turns, and archived threads remain readable.

### Tests for User Story 2 ⚠️

- [X] T035 [P] [US2] Unit test in `tests/unit/titles.test.ts` for the title convention (`data-model.md Agent.title`): first attempt, the attempt-N suffix, and the Supervisor.
- [X] T036 [P] [US2] Opt-in platform tests in `tests/platform/t3.test.ts`. They are skipped unless `FACTORY_PLATFORM_TESTS=1`, and run against live T3 + pi with a cheap model (quickstart §0). They check:
  - an idle launch of a `factory-pi` thread bound to a `git worktree add` worktree (research R3);
  - `/v1/me` resolution through `T3CODE_THREAD_ID`;
  - an explicit title survives a completed turn (R6);
  - `terminate` archives the thread and its transcript is still readable.

### Implementation for User Story 2

- [X] T037 [P] [US2] Implement the title builder in `src/core/titles.ts` (`data-model.md Agent.title`). Use it for every launch in `src/core/router.ts` and `src/core/supervisor.ts`, and store `data-model.md Agent.link` from the launch result.
- [X] T038 [US2] Implement the status poll loop in `src/core/watchdog.ts`. Every 30 s it calls `SessionHost.status` for every non-terminated agent and re-applies the title with `rename` if it has drifted (research R6). It is the shared loop that US4 extends.
- [X] T039 [US2] Name the T3 group per run (`Factory · <run id>`) in `src/core/host.ts`, so runs are distinguishable in T3 (FR-071).
- [X] T040 [US2] Add a section to all four role prompts (`prompts/supervisor.md`, `prompts/implementor.md`, `prompts/reviewer.md`, `prompts/acceptor.md`): messages typed by the user in T3 are user instructions, to be followed unless they break factory rules (FR-072).
- [X] T041 [US2] Implement the R3 fallback behind a config flag in `src/core/host.ts` and `src/core/tools/supervisor.ts`: the Implementor is launched with `workspaceStrategy: worktree`, and the path is read back to bind the Reviewer and Acceptor. It is enabled only if T036 shows that `existing_worktree` rejects externally created worktrees. **Not needed:** T036 showed that `existing_worktree` accepts factory-created worktrees.

**Checkpoint**: US1 + US2 make up the MVP. The factory delivers a feature and every agent can be watched live in T3.

---

## Phase 5: User Story 3 — Parallel, dependency-aware scheduling at full capacity (Priority: P2)

**Goal**: independent packages run in parallel up to the limit; dependents wait for merges; the Supervisor is woken every interval with a status report that flags unused capacity.

**Independent Test**: quickstart §3 (`--max-parallel 2`). The two independent packages run at the same time; the dependent one starts within one interval after the second merge.

### Tests for User Story 3 ⚠️

- [X] T042 [P] [US3] Unit test in `tests/unit/scheduler.test.ts`: readiness from dependencies; the capacity limit; failed packages counting as ready for retry.
- [X] T043 [P] [US3] Integration test in `tests/integration/parallel.test.ts` (FakeHost + fake clock). Two packages run concurrently, the dependent one is blocked until both merge, a third `start_attempt` at capacity is rejected, and a tick with ready work and free capacity produces an unused-capacity anomaly.

### Implementation for User Story 3

- [X] T044 [P] [US3] Implement `src/core/scheduler.ts`: derived `ready` (`data-model.md WorkPackage.dependsOn`, `WorkPackage.state`), active-package count, and free capacity (`data-model.md Config.maxParallelPackages`).
- [X] T045 [US3] Enforce readiness and capacity in `start_attempt` in `src/core/tools/supervisor.ts` (FR-011, FR-013), rejecting with `allowedNext`.
- [X] T046 [US3] Add the Supervisor timer in `src/core/supervisor.ts` (`data-model.md Config.supervisorIntervalMinutes`). Each tick sends the status report, at most one pending at a time.
- [X] T047 [US3] Implement the status report builder in `src/core/watchdog.ts`, per FR-050:
  - agents with role, package, state and time since last activity;
  - packages with state and phase;
  - ready packages and free capacity;
  - anomalies: unused capacity without a later `log_decision`.

  Use it for both the timer and the `status_report` tool.
- [X] T048 [US3] Add the readiness and capacity rules to `prompts/supervisor.md`: start every ready package while capacity remains, or `log_decision` why not (US3-4).

**Checkpoint**: Parallel delivery works and the factory never sits idle without a logged reason.

---

## Phase 6: User Story 4 — Automatic recovery from stuck or crashed agents (Priority: P2)

**Goal**: stuck and crashed agents are detected, reported and replaced with guidance. The Supervisor itself is replaced if it fails. The factory survives T3 outages and its own restarts.

**Independent Test**: quickstart §4 (crash and idle drill) and §8 (`kill -9` the core, then resume).

### Tests for User Story 4 ⚠️

- [X] T049 [P] [US4] Unit test in `tests/unit/watchdog.test.ts` (fake clock). It covers:
  - stuck only for the agent holding the phase, after the threshold, idle or working;
  - waiting agents are never flagged;
  - a crash is classified from `status` without a `session_shutdown` event;
  - a crash triggers an immediate wake.
- [X] T050 [P] [US4] Integration test in `tests/integration/recovery.test.ts`. It covers:
  - `replace_agent` terminates and launches a fresh agent with the same role and attempt, and the board, brief and guidance are delivered;
  - a stuck Supervisor is replaced by the core;
  - `HostUnavailable` pauses the run (`paused_host`), queues deliveries, and resumes them in order.
- [X] T051 [P] [US4] Integration test in `tests/integration/resume.test.ts`. The core process is killed mid-run and the run is resumed from `state.json`. Live threads are re-adopted, dead ones are marked terminated and reported, and merged packages are not redone (SC-008).

### Implementation for User Story 4

- [X] T052 [US4] Update `data-model.md Agent.lastActivityAt` and `Agent.state` from `/v1/events` in `src/core/api.ts`: `agent_start` → working, `agent_settled` → idle, `session_shutdown` → ended. Update `data-model.md Agent.lastMessageAt` in `src/core/router.ts`.
- [X] T053 [US4] Add stuck and crash detection to `src/core/watchdog.ts`:
  - **stuck:** the phase holder with `now − max(lastActivityAt, lastMessageAt) > Config.stuckThresholdMinutes` (`data-model.md Config.stuckThresholdMinutes`) is set to `stuck`;
  - **crash:** the poll finds the thread not alive or errored without a shutdown reason, so the agent is set to `crashed` and the Supervisor is woken immediately (FR-051, FR-052).
- [X] T054 [US4] Implement `replace_agent`, `nudge_agent` and `read_transcript` in `src/core/tools/supervisor.ts`:
  - `replace_agent` terminates the agent, sets `data-model.md Agent.replacedBy` and `Agent.endReason`, and launches a fresh same-role agent on the same attempt with board + brief + guidance (FR-054);
  - `nudge_agent` queues a message;
  - `read_transcript` proxies `SessionHost.transcript`.
- [X] T055 [US4] Implement Supervisor self-recovery in `src/core/supervisor.ts`. If the Supervisor is stuck (no completed turn within the threshold after a wake) or has crashed, the core terminates it and launches a fresh Supervisor with a state summary, logging `core.replace_supervisor` (FR-060).
- [X] T056 [US4] Implement handling for an unavailable host in `src/core/run.ts` and `src/core/router.ts` (research R7):
  - `HostUnavailable` sets `data-model.md Run.status` to `paused_host`;
  - outgoing messages are held in `data-model.md Run.pendingDeliveries`;
  - retry with exponential backoff (max 60 s);
  - flush in order on recovery;
  - log every transition.
- [X] T057 [US4] Implement resume in `src/core/run.ts` (FR-004). `factory run` on a non-finished run reloads `state.json`, re-adopts threads that `status` reports alive (and rewrites their binding records), marks the rest terminated, and wakes the Supervisor with a reconciliation report.
- [X] T058 [US4] Add recovery guidance to `prompts/supervisor.md`: read the transcript or error before replacing an agent; write targeted guidance; prefer `nudge_agent` for an idle agent that simply ended its turn; wait instead of replacing when provider errors are clearly transient.

**Checkpoint**: The factory recovers from crashes, hangs, T3 outages and its own restarts without human help.

---

## Phase 7: User Story 5 — Handling failed work packages (Priority: P2)

**Goal**: failed attempts are investigated and retried by entirely new agent trios with sharper briefs. Packages that keep failing are parked, and independent work continues.

**Independent Test**: quickstart §5 (`--max-review 1 --max-attempts 2` on the impossible fixture). Two attempts with distinct agent trios run, the package is parked with a write-up, and the run ends `ended_parked` with exit code 2.

### Tests for User Story 5 ⚠️

- [X] T059 [P] [US5] Integration test in `tests/integration/failure.test.ts`. It covers:
  - a major finding at the review limit fails the attempt;
  - the acceptance-rejection limit fails the attempt;
  - `start_attempt` `continue` reuses the worktree, `fresh` creates a new one;
  - new attempts never reuse agent ids;
  - auto-park at `Config.maxAttempts`;
  - dependents of a parked package are never started;
  - the run ends `ended_parked`.
- [X] T060 [P] [US5] Create the fixture `tests/fixtures/sample-002-impossible/`: a speckit feature with a deliberately contradictory acceptance criterion. Extend `scripts/make-sample-repo.sh` to install it as `specs/002-impossible`.

### Implementation for User Story 5

- [X] T061 [US5] Implement attempt failure in `src/core/tools/supervisor.ts` and `src/core/supervisor.ts`:
  - on failure from a limit or `fail_attempt`, set `data-model.md Attempt.outcome` to `failed` with `Attempt.failureReason`;
  - terminate the attempt's agents;
  - set the package to `failed`;
  - wake the Supervisor with the open findings (`data-model.md Attempt.openFindings`).
- [X] T062 [US5] Extend `start_attempt` in `src/core/tools/supervisor.ts`:
  - `continue` reuses the previous `data-model.md Attempt.worktreePath` / `Attempt.branch`;
  - `fresh` creates a new worktree and keeps the old branch;
  - always launch new agents with attempt-suffixed titles (FR-056), appending to `data-model.md WorkPackage.attempts`;
  - reject when `data-model.md Config.maxAttempts` is reached.
- [X] T063 [US5] Implement `amend_brief`, `fail_attempt` and `park_package` in `src/core/tools/supervisor.ts`:
  - `amend_brief` appends to `data-model.md WorkPackage.amendments` and to the board;
  - `park_package` sets `data-model.md WorkPackage.parkedWriteup`;
  - auto-park when attempts are exhausted;
  - the `finish_run` end condition also accepts "no package can move" (FR-061).
- [X] T064 [US5] Add failure-handling guidance to `prompts/supervisor.md`: investigate the worktree, board and transcripts; record the investigation on the board; amend the brief; choose `continue` vs `fresh` with a reason; write the park write-up.

**Checkpoint**: Failure is bounded and visible. A parked package never blocks unrelated work.

---

## Phase 8: User Story 6 — Factory dashboard (Priority: P3)

**Goal**: a local, read-only web page that shows packages and their tasks, active agents, per-role counts, the Supervisor action log and the boards, updating live.

**Independent Test**: quickstart §6. Every section is present, and a handoff appears within 5 s without a reload.

### Tests for User Story 6 ⚠️

- [X] T065 [P] [US6] Unit test in `tests/unit/dashboard.test.ts`:
  - the snapshot shape matches contracts/dashboard.md (counts per role, non-terminated agents only, the last 200 actions newest first);
  - the server binds only 127.0.0.1;
  - SSE emits a snapshot on connect and after a state change.

### Implementation for User Story 6

- [X] T066 [US6] Implement `src/core/dashboard.ts` per contracts/dashboard.md:
  - the snapshot builder, derived from state;
  - `GET /`, `/api/snapshot`, `/api/events` (SSE, 250 ms debounce) and `/api/boards/<id>`;
  - `node:http` bound to 127.0.0.1 on `data-model.md Config.dashboardPort`.

  Hook state changes from `src/core/store.ts` into it.
- [X] T067 [P] [US6] Build `src/dashboard/index.html` (vanilla JS, no build step) with:
  - a counts bar;
  - a packages table with expandable tasks, state, phase, attempt, cycle counts and times;
  - an agents table with T3 links;
  - the action log;
  - a board viewer.

  It uses `/api/events`.
- [X] T068 [US6] Start the dashboard in `src/core/run.ts` and print its URL together with the Supervisor's T3 link at startup.

**Checkpoint**: The whole factory can be seen at a glance.

---

## Phase 9: User Story 7 — Configure models and limits (Priority: P3)

**Goal**: a default model with per-role overrides; every limit configurable per project and per run; models validated before start; role prompts overridable.

**Independent Test**: quickstart §7. Reviewer threads use the reviewer model, the other roles use the default, and an unknown model exits with code 1 naming the setting.

### Tests for User Story 7 ⚠️

- [X] T069 [P] [US7] Extend `tests/unit/config.test.ts` to cover:
  - per-role model resolution (`data-model.md Config.models`, `Config.defaultModel` → `Agent.model`);
  - CLI flags > config.json > defaults for every key;
  - unknown-model rejection naming the setting;
  - prompt override resolution (`data-model.md Config.promptsDir`).

### Implementation for User Story 7

- [X] T070 [US7] Add per-role model resolution to `src/core/config.ts` (`models[role] ?? defaultModel`). Use it for every launch in `src/core/router.ts` and `src/core/supervisor.ts`, passing `modelSelection {instanceId: Config.t3.providerInstance, model}`, and store `data-model.md Agent.model`.
- [X] T071 [US7] Validate models against `pi --list-models` in `src/core/config.ts`. Refuse to start with exit code 1 and the offending key. Record the effective config in `data-model.md Run.config`.
- [X] T072 [US7] Add every CLI option from contracts/cli.md (`--model`, `--model-<role>`, `--max-parallel`, `--interval`, `--stuck`, `--max-review`, `--max-accept`, `--max-attempts`, `--port`) to `src/cli.ts`. Add the full-access and model checks to `doctor`.
- [X] T073 [US7] Implement role-prompt resolution in `src/core/api.ts` for `/v1/me`: `<repo>/.factory/prompts/<role>.md` overrides `prompts/<role>.md` (FR-093).

**Checkpoint**: All user stories are complete.

---

## Phase 10: Polish & Cross-Cutting Concerns

- [X] T074 [P] Write `README.md`. It covers:
  - prerequisites;
  - issuing the T3 token;
  - the `factory-pi` provider-instance snippet;
  - `factory doctor` / `run` / `status` / `stop`;
  - the run-folder layout;
  - how to watch runs in T3 and on the dashboard;
  - running headless on a remote host (everything on the remote, an SSH tunnel for the dashboard, tmux or systemd for the core).
- [X] T075 Run `npm run typecheck` and `npm test` (configured in `package.json`) and fix every finding. Confirm that no source file uses non-erasable TypeScript syntax.
- [X] T076 Run the quickstart.md validation end to end (§0–§8) on the sample repo with a cheap model. Record the results and any threshold tuning in `specs/001-agent-software-factory/quickstart.md` § Results.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all stories.** T009 → T010; T014 → T015; T016 needs T006, T009, T012.
- **US1 (Phase 3)**: depends on Foundational. This is the MVP core.
- **US2 (Phase 4)**: depends on US1. It titles and polls threads that US1 launches (T037 touches the launch sites from T026/T027).
- **US3 (Phase 5)**: depends on US1 (`start_attempt`, Supervisor lifecycle). Independent of US2.
- **US4 (Phase 6)**: depends on US1, and on US2's poll loop (T038). Independent of US3.
- **US5 (Phase 7)**: depends on US1. Independent of US2–US4.
- **US6 (Phase 8)**: depends on Foundational and US1 state. It is otherwise independent and can run alongside US3–US5.
- **US7 (Phase 9)**: depends on US1 (launch sites, CLI). Independent of the others.
- **Polish (Phase 10)**: depends on all stories.

### Within Each Story

- Tests (⚠️) come first and must fail.
- Then machine/state changes, then tool handlers, then lifecycle/wiring, then prompts.
- Prompt tasks are separate files and can run in parallel.

### Shared-file hot spots (don't run these in parallel)

- `src/core/tools/supervisor.ts`: T026, T045, T054, T061–T063.
- `src/core/supervisor.ts`: T027, T046, T055.
- `src/core/watchdog.ts`: T038, T047, T053.
- `prompts/supervisor.md`: T030, T040, T048, T058, T064.

---

## Parallel Examples

```text
# Phase 2 after T005:
T006 store.ts | T007 tasks.ts | T008 config.ts | T011 schemas.ts | T012 host.ts+FakeHost | T013 git.ts

# US1 tests, then role handlers, then prompts:
T017 pipeline.test.ts | T018 merge-safety.test.ts
T020 tools/common.ts | T021 tools/implementor.ts | T022 tools/reviewer.ts
T030 supervisor.md | T031 implementor.md | T032 reviewer.md | T033 acceptor.md

# After US1, stories that can proceed side by side (different files):
US3 (scheduler.ts) | US5 (failure fixture + tests) | US6 (dashboard.ts, index.html)
```

---

## Implementation Strategy

### MVP (US1 + US2, both P1)

1. Phases 1–2. Checkpoint: `npm test` is green for the foundation.
2. Phase 3 (US1). Validate on FakeHost (T017/T018), then the quickstart §2 smoke run.
3. Phase 4 (US2). Run quickstart §0 against live T3 first: T036 decides whether T041's fallback is needed.
4. **Stop and validate**: a real feature delivered sequentially, and every agent watchable in T3.

### Incremental delivery

5. US3 (parallelism) → US4 (recovery) → US5 (failure handling): this is what makes long unattended runs safe.
6. US6 (dashboard) and US7 (configuration).
7. Polish: README, typecheck, the full quickstart validation.

### Self-hosting note

Once US1–US5 work, later phases of this factory can be built by the factory itself. Run it on this repo's `specs/001-agent-software-factory/` with the remaining open tasks.
