# Feature Specification: Agent Software Factory

**Feature Branch**: `001-agent-software-factory`

**Created**: 2026-12-17

**Status**: Draft

**Input**: User description: "Build a software factory that is given a speckit feature directory and implements and delivers the described feature end-to-end by orchestrating pi agent sessions in the roles Supervisor, Implementor, Reviewer and Acceptor. Agents hand work to each other directly, each task runs in its own worktree and is merged back to the branch the factory was started from, each in-flight task has a message board, agents may use sub-agents, the Supervisor keeps the factory healthy and at full capacity, all sessions are live-watchable in T3 Code with proper names, a web dashboard shows tasks, agents and supervisor actions, and the model is configurable per role with a factory default." (Full description, interview decisions and research: see [research.md](./research.md).)

## Overview

The factory turns a finished speckit feature (spec, plan, tasks) into merged, reviewed and accepted code without a human driving each step. It runs a team of AI agents, each a separate agent session with one role:

- **Supervisor** (exactly one per run): the foreman. Plans work packages, schedules them, watches every agent, recovers from failures, verifies completed work and cleans up. Never changes the product's code itself.
- **Implementor** (one per active work package): writes the code and tests.
- **Reviewer** (one per active work package): reviews the Implementor's changes and sends findings back or approves.
- **Acceptor** (one per active work package): checks the result from a product owner's and end user's point of view by actually exercising it. It sends problems back or approves, merges and reports completion.

Flow per work package: Implementor → Reviewer → Acceptor → merged, with loops back to the Implementor. The Supervisor oversees all of them.

## Clarifications

### Session 2026-12-17 (architect interview)

- Q: Who owns and hosts the running agent sessions? → A: The session viewer the user watches with (T3 Code) hosts them. The factory creates and messages agents through it, so every agent is live-visible there.
- Q: Do Reviewer and Acceptor run in parallel or one after the other? → A: One after the other. Acceptance starts only after review approval, and any change made after acceptance feedback goes through review again.
- Q: What is the unit of work that gets its own worktree and agent trio? → A: A **work package**: a group of related tasks.md items, typically a phase or user story, formed by the Supervisor while respecting task order, dependencies and parallel markers.
- Q: How much supervision is deterministic vs. agent judgement? → A: The factory itself keeps state, runs the timer, detects stuck or crashed agents and ready work, and enforces hard limits. It wakes the Supervisor agent with a factual status report, and the Supervisor agent decides and acts through factory tools.
- Q: Which messaging layer do agents use? → A: Factory-provided tools. The factory records every message, spawns the recipient if needed, and delivers through the session host. No separate peer-to-peer messaging add-on is used.
- Q: What happens when an approved work package conflicts with the base branch? → A: The Acceptor brings the package up to date with the base branch first. Conflicts go back to the Implementor and the package passes review and acceptance again. Merges into the base branch happen one at a time.
- Q: When does the factory give up on a work package? → A: After a configurable number of fresh attempts (default 3) the package is parked as "needs human" with a write-up. The factory continues all work that doesn't depend on it.
- Q: Where do message boards live? → A: In the factory's own run folder, outside the product repository's history.
- Added requirement: the model is configurable per role, with a factory-wide default used for roles that have none.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Deliver a feature end-to-end through the agent pipeline (Priority: P1)

As a developer with a finished speckit feature directory, I start the factory on my repository and it delivers the feature on its own. It splits the tasks into work packages. For each package an Implementor builds it in an isolated worktree, a Reviewer reviews it, and an Acceptor tests it end-to-end, merges it into the branch I started from and marks its tasks done. At the end every task is done and merged, and I get a run report.

**Why this priority**: This is the factory's purpose. Without it nothing else matters. Running one work package at a time is already a viable MVP.

**Independent Test**: Start a run on a small sample repository with a speckit feature of 2–3 work packages, running one at a time. Verify that every tasks.md item ends up checked and every package's changes are on the base branch. Verify that each package has an implementation handoff, a review approval and an acceptance approval on record, and that a run report exists.

**Acceptance Scenarios**:

1. **Given** a git repository with a checked-out branch and a valid speckit feature directory, **When** the user starts the factory on it, **Then** the factory records that branch as the run's base branch, starts the Supervisor, and the Supervisor publishes a work package plan covering every open tasks.md item exactly once.
2. **Given** a ready work package, **When** the Supervisor starts it, **Then** an isolated worktree and branch are created from the current base branch, and an Implementor starts work there with the package's brief.
3. **Given** an Implementor that considers its work complete with tests passing, **When** it hands off, **Then** a Reviewer for that package is started if not already running and receives the handoff.
4. **Given** a Reviewer with findings, **When** it reports them, **Then** the findings are posted to the package's message board, each classified as major or minor, and the same package's Implementor receives them.
5. **Given** a Reviewer that approves, **When** it hands off, **Then** the package's Acceptor receives the work and verifies it against the feature's acceptance criteria by actually exercising it. For user-facing changes this includes browser or emulator testing.
6. **Given** an Acceptor that finds a problem, **When** it reports it, **Then** the problem is posted to the message board and the Implementor receives it. After the fix the package goes through review again before acceptance.
7. **Given** an Acceptor that approves, **When** it completes the package, **Then** the package branch is brought up to date with the base branch and re-verified. It is then merged into the base branch, its tasks are marked done in tasks.md on the base branch, and the Supervisor is notified.
8. **Given** a completion notification, **When** the Supervisor checks it, **Then** it confirms from the record that the package went through implementation, review approval, acceptance approval and merge, and cleans up the package's agent sessions and worktree.
9. **Given** all work packages are merged, **When** the Supervisor confirms the last one, **Then** it writes a final run report and the run ends.

---

### User Story 2 - Watch every agent live (Priority: P1)

As the user, I want to watch what each agent is doing while it works and see which agents are active. I do this in T3 Code, the tool I already use to watch agent sessions. Every session has a name that tells me which work package and role it is.

**Why this priority**: The factory runs unattended for long periods. Being able to see and steer what each agent is doing is how the user builds trust and catches problems early. The user named it a hard requirement.

**Independent Test**: Start a run, open T3 Code, and confirm that the Supervisor and each spawned package agent appear while running, named per convention, with their conversation and tool activity updating live.

**Acceptance Scenarios**:

1. **Given** a running factory, **When** any agent session starts, **Then** it appears in T3 Code within 30 seconds, named "<work package id> - <Role>" (e.g. "WP03 - Implementor"), or "Supervisor" for the Supervisor. Later attempts carry an attempt suffix (e.g. "WP03 - Implementor (attempt 2)").
2. **Given** an agent working, **When** the user opens its session in T3 Code, **Then** they see its messages and tool activity as they happen.
3. **Given** the user types a message into an agent's session in T3 Code, **When** the agent next takes a turn, **Then** it receives that message as an instruction. The user can steer any agent, including the Supervisor.
4. **Given** a session that has ended, **When** the user or the Supervisor looks it up, **Then** its full transcript is still available.

---

### User Story 3 - Parallel, dependency-aware scheduling at full capacity (Priority: P2)

As the user, I want independent work packages to run in parallel up to a limit I set. Packages that depend on others should wait until those are merged, and the factory should never sit idle while there is work it could do.

**Why this priority**: Parallelism is what makes the factory fast. Correct dependency handling keeps it from building on missing foundations. The core flow (US1) works without it.

**Independent Test**: Run a feature whose plan has two independent packages and one dependent package, with a parallel limit of 2. Verify the two independent packages run at the same time. Verify the dependent one starts only after both are merged, within one Supervisor interval.

**Acceptance Scenarios**:

1. **Given** several ready work packages and free capacity, **When** the Supervisor is woken, **Then** it starts as many as capacity allows.
2. **Given** the parallel limit is reached, **When** another package becomes ready, **Then** it waits and starts as soon as a slot frees up, at the latest at the next Supervisor wake-up.
3. **Given** a package that depends on another, **When** the other is not yet merged, **Then** the dependent package is not started.
4. **Given** the Supervisor wakes on its timer, **When** there are ready packages and free capacity it left unused, **Then** the status report flags this as an anomaly. The decision to leave it unused must be recorded with a reason in the action log.

---

### User Story 4 - Automatic recovery from stuck or crashed agents (Priority: P2)

As the user, I want the Supervisor to notice an agent that has crashed or has made no progress for too long. It should find out why from the agent's transcript or error, stop it, and hand its work to a fresh agent of the same role with guidance to avoid the same problem. Runs then keep going without me.

**Why this priority**: Long unattended runs will hit stuck turns, crashed sessions and provider errors. Without recovery a single hang stalls the whole run.

**Independent Test**: During a run, kill one agent's session and make another agent idle without handing off. Verify that both are detected within one Supervisor interval after the threshold. Verify each is replaced by a fresh agent of the same role on the same work package with guidance, and that the actions appear in the action log.

**Acceptance Scenarios**:

1. **Given** an agent with no message sent or received and no session activity for longer than the stuck threshold (default 10 minutes), **When** the factory checks, **Then** the agent is flagged as stuck in the Supervisor's next status report.
2. **Given** an agent that is idle while its work package is waiting on it, with no handoff sent, **When** the stuck threshold passes, **Then** it is flagged as stuck the same way.
3. **Given** an agent session that has ended unexpectedly or reports a fatal error, **When** the factory detects it, **Then** the Supervisor is woken immediately with the crash details instead of waiting for the next timer tick.
4. **Given** a stuck or crashed agent, **When** the Supervisor handles it, **Then** it reviews the transcript or error, terminates the agent, and starts a fresh agent of the same role on the same work package and worktree. The fresh agent gets the package's message board and the Supervisor's guidance on what went wrong.
5. **Given** the Supervisor itself is stuck or has crashed, **When** the factory detects it, **Then** the factory starts a fresh Supervisor that picks up from the recorded run state.

---

### User Story 5 - Handling failed work packages (Priority: P2)

As the user, I want work packages that fail to be investigated and retried with a sharper brief by a completely new team of agents. A package fails when review cycles run out with major findings left, or when acceptance keeps rejecting. A package that keeps failing should be parked for me instead of burning tokens forever.

**Why this priority**: Failure handling separates a factory that finishes from one that loops. It depends on the core flow.

**Independent Test**: Run a package with max review cycles set to 1 and a deliberately under-specified brief that leads to a major finding. Verify that the package fails and the Supervisor is notified. Verify that the Supervisor records an investigation and an amended brief, and that a new trio of agents starts a second attempt. Verify that with a max of 1 attempt the package is parked instead, with a write-up.

**Acceptance Scenarios**:

1. **Given** the review cycle limit (default 3) is reached and only minor findings remain, **When** the Reviewer decides, **Then** it approves. The remaining minor findings are recorded on the message board, and the package moves to acceptance.
2. **Given** the review cycle limit is reached and major findings remain, **When** the Reviewer decides, **Then** the attempt fails and the Supervisor is notified with the open findings.
3. **Given** the acceptance rejection limit (default 3) is reached, **When** the Acceptor rejects again, **Then** the attempt fails and the Supervisor is notified.
4. **Given** a failed attempt, **When** the Supervisor handles it, **Then** it may review the worktree, message board and transcripts. It records its findings and corrective actions, such as an amended brief. It decides whether the next attempt continues the existing worktree or starts fresh from the base branch, and records why.
5. **Given** a new attempt, **When** it starts, **Then** it uses a fresh Implementor, Reviewer and Acceptor. No agent from a failed attempt is reused for that package.
6. **Given** a package has failed the maximum number of attempts (default 3), **When** the Supervisor handles the last failure, **Then** the package is parked as "needs human" with a write-up. Work that doesn't depend on it continues, and the run ends with a report once nothing else can move.

---

### User Story 6 - Factory dashboard (Priority: P3)

As the user, I want a simple web dashboard that shows the run at a glance. It shows each work package and its tasks, with whether the package has started or finished and which phase it is in. It also lists the active agent sessions, how many agents are active per role, how many packages are active, the log of Supervisor actions, and each package's message board.

**Why this priority**: T3 Code shows individual sessions. The dashboard shows the whole factory. It is valuable but not required to deliver work.

**Independent Test**: During a run, open the dashboard and verify that every listed element is shown and updates within 5 seconds of a change without a manual reload.

**Acceptance Scenarios**:

1. **Given** a running or finished run, **When** the user opens the dashboard, **Then** they see every work package with its tasks, state (planned, ready, in progress, merged, failed, parked), current phase (implementing, reviewing, accepting, merging), attempt number, review and acceptance cycle counts, and start and finish times.
2. **Given** active agents, **When** the dashboard is open, **Then** it lists each active session with role, work package, attempt, state (working, idle, stuck, crashed) and time of last activity. It also shows the count of active agents per role and the count of active work packages.
3. **Given** the Supervisor acts, **When** the dashboard is open, **Then** the action appears in the Supervisor action log, newest first, with time, action, work package, agent and reason.
4. **Given** a work package, **When** the user selects it, **Then** its message board is shown.

---

### User Story 7 - Configure models and limits (Priority: P3)

As the user, I want to set a factory default model and optionally a different model per role, for example a stronger model for the Supervisor and Reviewer and a cheaper one for the Implementor. I also want to set the operating limits, both per project and per run.

**Why this priority**: Defaults are enough to run the factory. Tuning cost and quality per role matters once it works.

**Independent Test**: Configure a default model and a Reviewer-specific model, start a run, and verify that Reviewer sessions use the Reviewer model while all other roles use the default. Configure an unknown model and verify the run refuses to start with a clear message.

**Acceptance Scenarios**:

1. **Given** a factory default model and no role-specific model, **When** an agent of any role starts, **Then** it uses the default model.
2. **Given** a role-specific model is configured, **When** an agent of that role starts, **Then** it uses the role's model.
3. **Given** a configured model the agent harness doesn't know, **When** the user starts a run, **Then** the run refuses to start and names the offending setting.
4. **Given** project-level settings and a per-run override for a setting, **When** the run starts, **Then** the per-run value applies, and the effective configuration is recorded in the run state.

---

### Edge Cases

- **Session host unavailable**: T3 Code isn't running when a run starts, or stops responding during a run. The run refuses to start with a clear message, or pauses agent spawning and messaging, keeps state, and resumes when the host is back. Every transition is logged.
- **Factory restart**: The factory process stops (crash, reboot, user stop) mid-run. On restart it resumes the run from recorded state. Merged packages are not redone, and the Supervisor reconciles in-flight packages and agents. Running agents are re-adopted or replaced.
- **Out-of-order handoff**: An agent hands off to the wrong role, for example an Implementor straight to the Acceptor, or a role from another package. The factory rejects the message and tells the agent the allowed next step.
- **Agent finishes its turn without handing off**: This counts as stuck after the threshold (US4-2). The Supervisor may simply prompt the agent to continue.
- **Message to a terminated or failed-attempt agent**: The message is never delivered to a retired agent. It is routed to the current attempt's agent for that role, spawned on demand if needed.
- **Merge conflicts between parallel packages**: Handled by the update-before-merge rule. Conflicts go back to the Implementor, and only one merge into the base branch happens at a time.
- **User's checkout of the base branch has uncommitted changes**: The factory never overwrites or discards them. If a merge can't proceed safely, it stops merging and notifies the Supervisor and the user.
- **User commits to the base branch during a run**: Allowed. New packages and update-before-merge pick up the new commits.
- **tasks.md changes during a run**: The work package plan is based on the tasks at run start. Later edits to tasks.md by anyone other than the factory are not picked up automatically. The Supervisor may re-plan open packages on request.
- **All open tasks already done**: The run reports that there is nothing to do and ends.
- **Model provider errors or rate limits**: Repeated errors look like a crash or stuck agent and are handled by recovery. The Supervisor may wait instead of respawning when the cause is clearly transient.
- **Parked package blocks everything left**: The run ends with a report that lists the parked packages and everything waiting on them.
- **Sub-agent runs away**: Sub-agents belong to their parent agent. Terminating the parent terminates them, and their activity counts as the parent's progress.

## Requirements *(mandatory)*

### Functional Requirements

#### Starting and running

- **FR-001**: Users MUST be able to start a factory run by giving a speckit feature directory inside a git repository. The branch checked out at start is the run's **base branch**, and all accepted work is merged into it.
- **FR-002**: The factory MUST validate the input before starting: the feature directory contains spec.md and tasks.md, the repository is a git repository, and the configuration is valid with known models. It MUST refuse to start with a specific message if any check fails.
- **FR-003**: A run MUST have exactly one Supervisor at any time.
- **FR-004**: The factory MUST record run state (work packages, attempts, agents, cycle counts, effective configuration) durably. A stopped or crashed run MUST be resumable without redoing merged work.
- **FR-005**: Users MUST be able to stop a run gracefully and see its status from the command line. Stopping ends all agent sessions and keeps all state.
- **FR-006**: Tasks already checked as done in tasks.md at start MUST be treated as done and not planned again.

#### Work packages

- **FR-010**: The Supervisor MUST group the open tasks.md items into work packages. Each open item goes into exactly one package. Packages respect task order, phases, explicit dependencies and parallel markers. Each package has an id, a brief (goal, included tasks, relevant spec references, acceptance criteria), its dependencies on other packages, and the reason for the grouping.
- **FR-011**: A work package MUST count as ready only when all packages it depends on are merged.
- **FR-012**: Each work package attempt MUST run in its own isolated worktree and branch, created from the latest base branch when the attempt starts fresh.
- **FR-013**: The factory MUST NOT run more work packages at the same time than the configured maximum (default 3).
- **FR-014**: The Supervisor MUST be able to amend a work package's brief. Amendments are recorded with a reason and shown to the agents of later attempts.

#### Roles and pipeline

- **FR-020**: For each active work package attempt there MUST be at most one Implementor, one Reviewer and one Acceptor. Each MUST be started on demand when the first message addressed to it is sent.
- **FR-021**: The Supervisor MUST NOT change the product repository's code or tests. It may read anything. Its only effects are through factory tools.
- **FR-022**: The Implementor MUST hand off to the Reviewer only when it considers the package complete and its tests pass. The handoff summarises what was done.
- **FR-023**: The Reviewer MUST either approve or return findings. Each finding is classified as **major** (blocks acceptance) or **minor** (doesn't block). Findings go to the message board and to the Implementor, minor ones too: below the review cycle limit, work with any open finding is never approved.
- **FR-024**: Review cycles per attempt MUST be limited by a configurable maximum (default 3). At the limit, the Reviewer approves if only minor findings remain and records them on the board. If major findings remain, the attempt fails and the Supervisor is notified.
- **FR-025**: The Acceptor MUST start only after review approval. It verifies the package against the feature's acceptance criteria and the package brief by actually exercising the behaviour. For user-facing changes this includes browser or emulator testing. For packages with nothing user-facing, it verifies through the most end-to-end means available and records why no UI testing applied.
- **FR-026**: When the Acceptor finds problems, it MUST post them to the message board and send them to the Implementor. Fixed work MUST pass review again before acceptance. Acceptance rejections per attempt MUST be limited by a configurable maximum (default 3), after which the attempt fails and the Supervisor is notified.
- **FR-027**: Before merging, the Acceptor MUST bring the package branch up to date with the base branch and re-verify it. If conflicts arise, the package goes back to the Implementor and passes review and acceptance again.
- **FR-028**: On approval, the Acceptor MUST merge the package into the base branch, mark the package's tasks as done in tasks.md on the base branch, and notify the Supervisor. Only one merge into the base branch may happen at a time.
- **FR-029**: The factory MUST NOT merge into the base branch any package that lacks a recorded review approval and acceptance approval for its current state.
- **FR-030**: The factory MUST NOT discard or overwrite uncommitted changes in the user's checkout. If a merge can't be done safely, it MUST stop and notify the Supervisor and the user.
- **FR-031**: Agents MAY delegate parts of their work to sub-agents. Sub-agents report only to the agent that started them and cannot use factory messaging or handoff tools. The parent agent remains responsible for its role's handoff. Sub-agent activity SHOULD be visible under the parent session where the session host supports it.

#### Messaging and message boards

- **FR-040**: Agents MUST address other agents of the same work package attempt by role, not by session identity. The factory resolves the recipient and starts it if it isn't running.
- **FR-041**: A message to an idle agent MUST wake it. A message to a busy agent MUST be queued and delivered when its current turn ends, without interrupting it.
- **FR-042**: The factory MUST reject messages that break the pipeline order or address another work package, and tell the sender the allowed next steps.
- **FR-043**: Every inter-agent message, handoff, verdict and Supervisor instruction MUST be recorded in a message audit log with time, sender, recipient, work package and attempt.
- **FR-044**: Each work package MUST have a message board: a chronological, human-readable record of important process messages (handoff summaries, review findings, acceptance findings, residual minor findings, Supervisor decisions and guidance). Every entry carries author role, attempt, time and kind. All agents of the package and the Supervisor MUST be able to read it and add to it. Boards MUST be kept after the package ends and MUST NOT be part of the product repository's history.
- **FR-045**: Agents of different work packages MUST NOT message each other in this version. Lasting lessons MAY be shared by updating the repository's agent guidance file (AGENTS.md) as part of a package's changes, so later worktrees inherit it.

#### Supervisor

- **FR-050**: The factory MUST wake the Supervisor on a configurable interval (default 5 minutes) with a status report. The report covers every agent with role, package, state and time since last activity. It also lists every package with state and phase, the ready packages, free capacity, and detected anomalies (stuck agents, crashed agents, unused capacity, process violations).
- **FR-051**: The factory MUST also wake the Supervisor immediately when a package completes, an attempt fails, or an agent crashes.
- **FR-052**: The factory MUST flag an agent as stuck when no message has been sent or received and no session activity has happened for longer than the configurable stuck threshold (default 10 minutes). This includes an idle agent that the work package is waiting on.
- **FR-053**: The Supervisor MUST have factory tools to:
  - list agents and their states, and read any agent's transcript and error information;
  - read message boards and post to them;
  - read the run state;
  - start a work package attempt;
  - terminate an agent, and start a fresh agent of a given role on a package with guidance;
  - amend a package brief;
  - fail, retry or park a package;
  - verify a completed package against its process record;
  - clean up a package's resources;
  - write the final run report.
- **FR-054**: For a stuck or crashed agent, the Supervisor MUST review the transcript or error, terminate the agent, and start a fresh agent of the same role on the same package and worktree, with guidance derived from the cause.
- **FR-055**: On a completion notification, the Supervisor MUST verify from the record that the package was implemented, review-approved, acceptance-approved and merged, and that its tasks are marked done. It MUST take corrective action and log it if anything is missing.
- **FR-056**: On a failed attempt, the Supervisor MUST record an investigation and corrective action. It decides to continue the existing worktree or restart from the base branch, and starts the next attempt with an entirely new set of agents.
- **FR-057**: A work package that has failed the configurable maximum number of attempts (default 3) MUST be parked as "needs human", with a write-up of what was tried and why it failed. The factory MUST continue all work that doesn't depend on it.
- **FR-058**: When a package is merged or abandoned, its agent sessions MUST be ended, and the worktree removed. The branch of a merged package is removed. The branch of an abandoned or parked package is kept for inspection. Transcripts are kept.
- **FR-059**: Every Supervisor action MUST be recorded in the Supervisor action log with time, action, work package, agent and reason.
- **FR-060**: If the Supervisor's own session gets stuck or crashes, the factory MUST start a fresh Supervisor that continues from the recorded run state.
- **FR-061**: The run MUST end when every package is merged, or when no further progress is possible because everything left is parked or depends on a parked package. The Supervisor writes a final run report covering packages, attempts, parked items, and notable incidents.
- **FR-062**: The factory itself, not agent judgement, MUST enforce the hard limits: one Supervisor, one agent per role per package attempt, maximum parallel packages, cycle and attempt counts, pipeline order, and the merge preconditions.

#### Visibility

- **FR-070**: Every agent session, including the Supervisor, MUST be live-watchable in T3 Code while it runs, showing its conversation and tool activity as they happen.
- **FR-071**: Sessions MUST be named "<work package id> - <Role>", with " (attempt N)" for attempts after the first, and "Supervisor" for the Supervisor. Sessions of one run MUST be distinguishable from other runs and other work in T3 Code.
- **FR-072**: Users MUST be able to message any agent directly through T3 Code. The agent treats such messages as user instructions.
- **FR-073**: Transcripts of ended sessions MUST remain available to the Supervisor and the user.

#### Dashboard

- **FR-080**: The factory MUST provide a web dashboard. It shows each work package with its tasks, state, current phase, attempt, cycle counts and start/finish times. It shows active agent sessions with role, package, attempt, state and last activity, the number of active agents per role, the number of active packages, the Supervisor action log, and each package's message board.
- **FR-081**: The dashboard MUST reflect changes within 5 seconds without a manual reload.
- **FR-082**: The dashboard MUST be read-only and reachable only from the local machine by default.

#### Configuration

- **FR-090**: Users MUST be able to set a factory default model and, optionally, a model per role (Supervisor, Implementor, Reviewer, Acceptor). Each is given as the agent harness's model string. An agent uses its role's model if set, otherwise the factory default.
- **FR-091**: The following MUST be configurable, with the stated defaults:
  - maximum parallel work packages (3);
  - Supervisor wake interval (5 min);
  - stuck threshold (10 min);
  - maximum review cycles (3);
  - maximum acceptance rejections (3);
  - maximum attempts per work package (3).
- **FR-092**: Configuration MUST be settable per project and overridable per run. The effective configuration MUST be recorded with the run.
- **FR-093**: Each role's standing instructions MUST be editable by the user without changing the factory itself.

#### Tooling boundary

- **FR-100**: The factory MUST provide only tools for factory operations (messaging, handoff, message boards, status, supervision, merging). Agents do development work with the agent harness's standard tools and the tools and skills available in the workspace.
- **FR-101**: Each role MUST get only the factory tools its role needs. Only the Acceptor can complete and merge a package. Only the Supervisor can start, terminate or replace agents and change package state.

### Key Entities

- **Run**: One factory execution for one speckit feature directory. It has a base branch, effective configuration, state (running, stopped, finished, ended with parked work), start and end times, and the final report.
- **Work Package**: A group of tasks.md items delivered together. It has an id, brief, amendments, dependencies, state, phase, attempts, and a message board.
- **Attempt**: One try at a work package by one trio of agents. It has a number, worktree and branch, review and acceptance cycle counts, outcome, and failure write-up.
- **Agent**: One agent session. It has a role, work package and attempt (except the Supervisor), session name, model, state (starting, working, idle, stuck, crashed, terminated), last activity, and a link to its live session and transcript.
- **Message**: A recorded communication between agents or from the Supervisor. It has sender, recipient role, work package, attempt, kind (handoff, findings, verdict, guidance, note), body and time.
- **Message Board Entry**: A human-readable process record on a package's board. It has author role, attempt, kind, time and content.
- **Supervisor Action**: A logged Supervisor decision. It has time, action type, work package, agent and reason.
- **Configuration**: Default and per-role models, limits and intervals, and role instructions, at project level with per-run overrides.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On a reference sample feature with at least 5 work packages, a run completes with 100% of tasks done and merged and no human intervention.
- **SC-002**: 100% of packages merged into the base branch have a recorded implementation handoff, review approval and acceptance approval for the merged state (zero unapproved merges).
- **SC-003**: A crashed agent is replaced within 2 minutes of the crash. A stuck agent is replaced within one Supervisor interval after crossing the stuck threshold (≤ 15 minutes with defaults).
- **SC-004**: Throughout a run, there is no period longer than one Supervisor interval during which a ready package and free capacity exist at the same time without a logged reason.
- **SC-005**: 100% of agent sessions appear in T3 Code within 30 seconds of starting, named per convention.
- **SC-006**: The dashboard reflects any state change within 5 seconds.
- **SC-007**: 100% of Supervisor actions appear in the action log with a reason.
- **SC-008**: After a factory restart mid-run, the run continues to completion with no merged package redone and no work lost from the base branch.
- **SC-009**: Using only the dashboard and message board, a user can tell within 1 minute what any active package is doing, who holds it, and what is blocking it.
- **SC-010**: A package that cannot succeed is parked after at most the configured number of attempts, and the rest of the run still completes everything that doesn't depend on it.

## Assumptions

- **Single machine**: The factory, the session host and all agents run on one machine, for one repository and one speckit feature per run.
- **Fixed platform**: pi is the agent harness and T3 Code is the session host and viewer. These are user-mandated constraints, not open design choices. The installed T3 Code is 0.1.16. Its command line covers starting, naming, messaging, reading and re-configuring threads. Stopping threads is documented only for its agent-facing (MCP) interface, and must be confirmed during planning. See [research.md](./research.md).
- **Session host running**: T3 Code is running for the duration of a run, either the desktop app or its headless server mode.
- **Trusted environment**: Agents run with full permission to act in their worktrees without approval prompts. The session host must be configured so unattended agents are never blocked waiting for tool approval.
- **Speckit input**: The input follows the speckit layout (spec.md, plan.md, tasks.md with T-numbered checkbox items, phases and [P] parallel markers). Dependencies come from phases, ordering, [P] markers and any explicit notes.
- **Testing tools**: The tools the Acceptor needs for end-to-end testing (browser automation, emulators, project run scripts) come from the agent harness and the workspace, not from the factory.
- **No external review**: No pull requests or external review systems are involved. Integration is a direct merge into the base branch.
- **No budgets**: Cost and token budgets are out of scope. Runaway cost is bounded by the cycle and attempt limits.
- **No cross-package messaging**: Cross-package agent communication and shared "tribal knowledge" beyond AGENTS.md are out of scope, but the design should not rule them out.
- **Single user**: There is no authentication on the dashboard beyond local-only access.
- **Prototype as reference only**: The earlier prototype is a reference for lessons learned. No code is reused.
