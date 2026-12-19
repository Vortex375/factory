# Feature Specification: Verifiable Delivery

**Feature Branch**: `002-verifiable-delivery`

**Created**: 2026-12-19

**Status**: Draft

**Input**: User description: "Verifiable delivery: requirement traceability, honest task completion and human decision requests for the Agent Software Factory. A review of three features the factory delivered on a real project found defects that slipped through because the factory trusted agents' claims of 'done' and 'verified' without checking them. The factory must stay project-neutral. (1) Requirements ledger, (2) honest task completion, (3) decision requests. Out of scope: changes to how agents use git; feature-level review, verification planning and prompt changes (a separate change)."

## Overview

Today the factory trusts what its agents say. A Reviewer approves "everything covered", an Acceptor accepts with one free-text evidence field, and the core marks every task of a merged package as done. A review of three delivered features found requirements nobody checked, tasks ticked although their own conditions were not met, criteria never verified, and product questions the agents decided on their own.

This change makes delivery verifiable. The core knows every requirement of the feature, makes the Reviewer and Acceptor answer for each one with evidence, and ticks only tasks that are reported done. Product questions no longer get decided silently inside one agent's turn: they go to the Supervisor, which decides them so the run keeps moving, and every such decision is reported to the user at the end. A run that leaves anything unmet, unverified, waived or open says so in its status. All of it works from the standard speckit feature directory, so it applies to any project.

## Clarifications

### Session 2026-12-19

- Q: When only work blocked by a product question remains, should the run wait for the user? → A: No. The factory stays as autonomous as possible. The Supervisor makes opinionated choices to keep moving, and every choice is documented and reported at the end.
- Q: Should requirements reported "not verifiable here" stop a run from ending as plain finished? → A: Yes. The run ends with the incomplete status.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Every requirement is answered for with evidence (Priority: P1)

As the user, I want every requirement of my feature (functional requirements, success criteria, acceptance scenarios and interface contracts) to be assigned to a work package and checked by its Reviewer and Acceptor, with evidence I can read. A package cannot pass review or acceptance while one of its requirements is unanswered or not met.

**Why this priority**: Most defects in the reviewed delivery were requirements that nobody compared against the code. This is the largest single gain in delivered quality.

**Independent Test**: Run the factory on a sample feature whose packages are driven by scripted agents. Try to approve and accept a package with one requirement missing from the report, and with one marked not met. Both are refused. A complete report is accepted, and the ledger shows each requirement with its status and evidence.

**Acceptance Scenarios**:

1. **Given** a feature with requirements FR-001 to FR-005, SC-001 to SC-002, two user stories with acceptance scenarios and one contract file, **When** the Supervisor plans packages and leaves FR-004 unassigned, **Then** the plan is rejected, naming FR-004, and the Supervisor is told what to do next.
2. **Given** a planned package, **When** its Implementor, Reviewer and Acceptor read their brief, **Then** the brief contains the exact text of every requirement assigned to the package, inserted by the factory.
3. **Given** a package in review, **When** the Reviewer approves without an entry for one of the package's requirements, **Then** the verdict is refused, naming the missing requirement.
4. **Given** a package in review, **When** the Reviewer reports a requirement as not met, **Then** the work goes back to the Implementor with that requirement as a major finding, whatever verdict the Reviewer chose.
5. **Given** a package in acceptance, **When** the Acceptor reports every requirement as met with evidence, **Then** the package can be completed, and the ledger records each requirement's status, evidence, role and time.
6. **Given** a package in acceptance, **When** the Acceptor reports a requirement as not verifiable here with a reason, **Then** the package can be completed, the requirement is listed as "Not verified" on the dashboard and in the final report with that reason, and the run cannot end as plain finished.

---

### User Story 2 - Only finished tasks are ticked (Priority: P1)

As the user, I want tasks.md to show only tasks that were actually done. When a package merges, the Acceptor reports each of its tasks as done or not done with a reason, and only done tasks are ticked. A run that leaves tasks open, or requirements unmet, waived or unverified, does not report itself as finished.

**Why this priority**: The reviewed delivery ticked tasks whose own conditions failed (a missed accuracy target, a platform never tested). A wrongly ticked task hides work from the user and from any later run.

**Independent Test**: Complete a package whose Acceptor reports one task done and one not done, the latter tied to a Supervisor decision. After the merge, tasks.md has only the first task ticked, the report lists the second as open with its reason, and the run ends with the incomplete status and its exit code.

**Acceptance Scenarios**:

1. **Given** a package with tasks T010 and T011, **When** the Acceptor completes it reporting T010 done and T011 not done because its stated threshold was missed, **Then** only T010 is ticked in tasks.md on the base branch.
2. **Given** an Acceptor completing a package, **When** its report omits one of the package's tasks, **Then** the completion is refused, naming the task.
3. **Given** an Acceptor completing a package with a task reported not done, **When** no Supervisor decision allows that task to stay open, **Then** the completion is refused and the Acceptor is told to send the work back or raise a decision request.
4. **Given** a run where every package is merged but a task is still open, **When** the run ends, **Then** its status is the incomplete status, the command exits with the incomplete exit code, and the report lists the open task, its reason and the decision that left it open.
5. **Given** a run where every task is done and every requirement is met or out of factory scope, **When** the run ends, **Then** its status is finished and the command exits 0.

---

### User Story 3 - Product questions are decided openly and reported (Priority: P2)

As the user, I want agents to stop deciding product or specification questions on their own inside a single turn: a target that can't be reached, an ambiguous requirement, two requirements that conflict. They raise the question to the Supervisor. The Supervisor decides it, even when the choice is opinionated, so the run keeps moving without me. Every decision is recorded with its reasoning and listed in the report, so I can review and, where I disagree, follow up.

**Why this priority**: The reviewed delivery contained product decisions made silently by agents, for example accepting a missed target. The factory should stay autonomous, but its judgement calls must be visible. It builds on stories 1 and 2, since waivers and open tasks refer to decisions.

**Independent Test**: Have an agent raise a decision request about a target it cannot reach. The Supervisor decides it, waiving the target with a reason. Check that the decision is on the board, delivered to the agent, shown on the dashboard, listed in the report under decisions made by the Supervisor, that the requirement shows as waived, and that the run ends with the incomplete status.

**Acceptance Scenarios**:

1. **Given** an agent working on a package, **When** it raises a decision request with a question, context and the options it sees, **Then** the request is recorded with an id, logged, posted to the package's board, and the Supervisor is woken with it.
2. **Given** an open decision request, **When** the Supervisor decides it, **Then** the decision, the option chosen and its reasoning are recorded, posted to the board, and delivered to the agent that asked (or, if it has ended, kept for the package's next agent).
3. **Given** a requirement that cannot be met as written, **When** the Supervisor's decision waives it, **Then** the ledger shows the requirement as waived with a reference to the decision, the package can complete, and the run cannot end as plain finished.
4. **Given** a finished or incomplete run, **When** the user reads the report, **Then** it lists every decision the Supervisor made, with the question, the options, the choice, the reasoning and what it waived or left open.
5. **Given** a decision request that is still open, **When** the Supervisor is woken on its regular interval, **Then** the status report shows the open request and its age, so it cannot be forgotten.
6. **Given** a run that ends, **When** a decision request is still open, **Then** the run ends with the incomplete status and the report lists the open request.

---

### Edge Cases

- The feature directory has no requirement identifiers at all (an older or hand-written spec): the ledger is empty, the factory warns at start, and review and acceptance work as before apart from the task report.
- The same identifier appears twice in the spec: the factory refuses to start and names the duplicate.
- A requirement applies to the whole feature rather than one package (for example a success criterion measured across everything): the Supervisor assigns it to the package best placed to verify it, typically the last one; it may be assigned to several packages, and it counts as met only when every package it is assigned to reports it met.
- A requirement cannot be checked by the factory at all (for example a user-satisfaction outcome measured after release): the Supervisor marks it out of factory scope with a reason at planning; it is listed in the report as not verified by the factory and does not block anything.
- The spec is edited while a run is in progress: the ledger keeps the requirements captured at run start; the change is noted in the report.
- A later attempt of a package starts: earlier ledger entries for that package are kept as history, but the new attempt must answer every requirement again.
- An agent raises the same question twice: the second request refers to the first instead of creating a duplicate open item.
- The Supervisor decides a question that the spec already answers: the decision still stands, but the report shows the requirement text next to it so the user can spot the contradiction.
- A run is resumed after a crash: ledger, task reports and decision requests are restored from the run folder.

## Requirements *(mandatory)*

### Functional Requirements

#### Requirements ledger

- **FR-001**: At run start the factory MUST extract the feature's requirements from the feature directory: functional requirements (FR-nnn), success criteria (SC-nnn), each acceptance scenario of each user story (identified by story and scenario number), and each interface contract file in the contracts folder. Each requirement keeps its identifier and exact text.
- **FR-002**: The factory MUST refuse to start a run whose spec contains a duplicate requirement identifier, naming it. It MUST warn, and continue, when the feature has no requirements to extract.
- **FR-003**: When the Supervisor plans work packages, every requirement MUST be assigned to at least one package or marked out of factory scope with a reason. The factory MUST reject a plan that leaves a requirement neither assigned nor marked, naming each one.
- **FR-004**: Each package's brief MUST contain the exact text of every requirement assigned to it, inserted by the factory rather than paraphrased by the Supervisor.
- **FR-005**: The Reviewer's verdict and the Acceptor's completion MUST include an entry for every requirement assigned to the package, with a status of met, not met or not verifiable here. Met requires concrete evidence (a test, a file location, a command and its output, or steps and observed results). Not met and not verifiable here require a reason.
- **FR-006**: The factory MUST refuse a verdict or completion that leaves an assigned requirement without an entry, or gives met without evidence, naming what is missing.
- **FR-007**: A requirement reported not met MUST never be approved or accepted. In review it becomes a major finding and the work goes back to the Implementor. In acceptance it is a rejection. The only way past an unmeetable requirement is a waiver through a Supervisor decision (FR-032).
- **FR-008**: A requirement reported not verifiable here MUST NOT block the package's completion. It MUST be listed, with its reason, package and the role that reported it, under "Not verified" on the dashboard and in the final report, and it counts against a plain finished status (FR-024).
- **FR-009**: A requirement assigned to several packages MUST count as met only when every package reports it met or waived.
- **FR-010**: The ledger (requirements, assignments, every reported status with evidence, role, package, attempt and time) MUST be stored durably in the run folder, survive a core restart, and be shown on the dashboard and summarised in the final report.

#### Task completion

- **FR-020**: The Acceptor's completion MUST report every task of the package as done or not done, with a reason for not done. A task whose stated condition (for example a threshold or a platform) was not met MUST be reported not done.
- **FR-021**: The factory MUST refuse a completion that omits a task of the package, naming it, and MUST refuse a completion with a not-done task unless a Supervisor decision allows that task to stay open.
- **FR-022**: On merge the factory MUST tick in tasks.md only the tasks reported done. Tasks reported not done stay unticked and are recorded with their reason and decision.
- **FR-023**: The final report MUST list every open task with its package, reason and decision.
- **FR-024**: A run whose packages are all merged MUST end as finished only when every task is done and every requirement is met or out of factory scope. If any task is open, any decision request is open, or any requirement is not met, waived or not verified, the run MUST end with a distinct incomplete status, and the run command MUST exit with a distinct exit code for it. A parked package keeps its existing status and exit code, which take precedence.
- **FR-025**: In a queue of features, the queue MUST continue after a run that ends with the incomplete status, since its packages are merged. It still stops after a parked run. The queue's exit code is the most severe of its runs.

#### Decision requests

- **FR-030**: Every agent role MUST be able to raise a decision request with a question, its context, the options it sees and the package it concerns. A request may name requirements or tasks it affects.
- **FR-031**: A new request MUST be recorded with an id, logged in the action log, posted to the package's board, and MUST wake the Supervisor. A request repeating an open one from the same package MUST be linked to it rather than counted twice.
- **FR-032**: The Supervisor MUST decide every request, recording the option chosen and its reasoning. To keep the run moving it MAY make opinionated choices, including waiving a named requirement or allowing a named task to stay open. The ledger then shows the requirement as waived, or the task as open, with a reference to the decision.
- **FR-033**: A decision MUST be posted to the package's board and delivered to the agent that raised the request. If that agent has ended, the decision MUST be included in the brief of the package's next agent of that role.
- **FR-034**: Open requests and their age MUST appear in the Supervisor's status reports, and on the dashboard, until decided.
- **FR-035**: The final report MUST list every decision the Supervisor made, with the question, options, choice, reasoning, and anything it waived or left open, so the user can review them. Open requests at the end of a run MUST be listed separately.
- **FR-036**: Work that depends on an open request MUST NOT be treated as complete: a task tied to an open request stays unticked, and a requirement tied to one is not counted as met.
- **FR-037**: The factory MUST enforce these rules in code: what may be completed, what may be ticked, and that waivers and open tasks come only from a recorded Supervisor decision. Agents only judge.

### Key Entities

- **Requirement**: One checkable statement of the feature: a functional requirement, a success criterion, an acceptance scenario or a contract file. It has an identifier, its exact text, its kind, the packages it is assigned to (or an out-of-scope reason), and its current status.
- **Ledger entry**: One report on one requirement by one role for one package attempt: status (met, not met, not verifiable here), evidence or reason, and time. A requirement's current status is derived from the latest entries across its packages and any waiver.
- **Task report**: The Acceptor's statement for one task of a package at completion: done or not done, the reason, and the linked decision request.
- **Decision request**: A question raised by an agent: id, package, raising role and agent, question, context, options, affected requirements and tasks, state (open or decided), and the Supervisor's decision with the chosen option, reasoning, time, and any waivers or open tasks it allows.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a scripted test run, 100% of attempts to approve or accept a package with an unanswered or not-met requirement are refused, and each refusal names the requirement.
- **SC-002**: In a scripted test run, a task is ticked in tasks.md only when the completion reported it done: 0 tasks reported not done end up ticked.
- **SC-003**: For a finished or incomplete run, the user can see from the report alone the status and evidence of every requirement, every open task and every decision the Supervisor made, without reading boards or transcripts.
- **SC-004**: A decision request raised by an agent appears on the dashboard within 5 seconds, and no request stays undecided across more than one Supervisor wake-up.
- **SC-005**: Re-running the reviewed delivery's situations (a missed target, an untested platform, an unverified multi-user scenario) through a scripted run surfaces each one in the report as an open task, a decision or a "Not verified" item, and the run ends with the incomplete status rather than finished.
- **SC-006**: No run requires the user's input to reach its end: decision requests never leave a run waiting.
- **SC-007**: The change works for any speckit feature that uses the standard identifiers, with no project-specific configuration.

## Assumptions

- Features follow the standard speckit spec layout: FR-nnn and SC-nnn identifiers, "User Story N" headings with numbered acceptance scenarios, and an optional contracts folder. Specs without these identifiers still run, with an empty ledger.
- Contract files are tracked as one requirement per file. Checking them clause by clause is left to the Reviewer and Acceptor.
- The Reviewer reports on requirements from code and tests; the Acceptor from exercising the behaviour. Both reports are kept; the Acceptor's latest report decides the package's status.
- A package may merge with a task left open only when a Supervisor decision allows it. Merging the finished part is more useful than holding all of it back.
- The user reviews the Supervisor's decisions after the run. Overriding one means changing the spec or tasks and running the feature again; there is no separate answer channel. The user can still message the Supervisor directly in its live session, as today.
- The incomplete exit code is new and distinct from 0 (finished), 1 (error) and 2 (parked).
- Feature-level review, verification planning and changes to the agents' review guidance are covered by a separate change. This change adds only the instructions agents need to use the new reports and requests.
- How agents use git is unchanged.
