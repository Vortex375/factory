# Feature Specification: Thorough Verification

**Feature Branch**: `003-thorough-verification`

**Created**: 2026-12-19

**Status**: Draft

**Input**: User description: "Thorough verification: a feature-level review, an up-front verification plan, and sharper review and acceptance guidance for the Agent Software Factory. A review of three features the factory delivered on a real project found defects that package-level review could not or did not catch. The factory must stay project-neutral. Builds on 002-verifiable-delivery. The factory stays autonomous: nothing waits for the user; gaps are decided by the Supervisor and reported. Out of scope: restricting agents' git commands; the requirements ledger, task completion and decision requests themselves (002)."

## Overview

Package-level review has blind spots by construction. Each Reviewer sees one package, so it can't notice that two packages implement the same idea differently, or that code is duplicated across them. Verification needs (a second device, a second user, a running database) surface only when an Acceptor is already at the end of its work and finds them missing. And the review guidance didn't direct attention to the defects that slipped through: test doubles that ignore parameters, partial failures, data rules held only in application code, tests that were silently skipped, and files that didn't belong.

This change closes those gaps. A feature-level review runs after the last package merges. A verification plan is made at planning time, so missing capabilities are known and decided up front. And the default Reviewer and Acceptor instructions name the specific checks that would have caught the reviewed defects. It builds on 002-verifiable-delivery: requirement identifiers, the ledger's statuses, Supervisor decisions and the incomplete run status.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The whole feature is reviewed before the run ends (Priority: P1)

As the user, I want the complete feature (everything the run merged) reviewed once as a whole before the run ends, against the full spec, the contracts and my repository's standards documents. The review looks for what package reviews cannot see. Its findings are fixed through the normal pipeline, and I'm told about anything left.

**Why this priority**: The reviewed delivery's cross-package defects (one concept implemented two ways, inconsistent behaviour between components, duplicated validation, uneven tracing, terminology violations, stray files, components that must be released together) were invisible to every package review.

**Independent Test**: Run a sample feature with scripted agents where two packages implement the same rule differently. After the last merge, a feature review starts, reports the inconsistency as a major finding, a fix package is created and merged, a second feature-review round finds nothing major, and the run ends.

**Acceptance Scenarios**:

1. **Given** a run whose packages are all merged or parked, **When** the last package merges, **Then** the factory starts a feature review with a fresh reviewer session before the run can end.
2. **Given** a feature review, **When** the reviewer starts, **Then** it is given the full spec, the contracts, the requirements ledger, the repository's standards documents and the complete set of changes the run merged into the base branch.
3. **Given** a feature review with findings, **When** the reviewer reports them, **Then** each finding is classified major or minor, recorded on a feature-level board, and the Supervisor is woken to turn them into fix packages.
4. **Given** fix packages created from feature-review findings, **When** they have all merged, **Then** the feature review runs again, up to the configured number of rounds.
5. **Given** the round limit is reached, **When** findings remain, **Then** remaining minor findings are recorded as residual, remaining major findings are listed in the report, and the run cannot end as finished while a major finding remains.
6. **Given** a feature review that finds components that must be released together, **When** the run ends, **Then** the report has a release notes section that states the coupling.

---

### User Story 2 - Verification needs are known before work starts (Priority: P1)

As the user, I want the factory to plan at the start how each success criterion and acceptance scenario will be verified, and what that needs. Anything the environment can't provide is flagged and decided right away, not discovered by an Acceptor at the end. I can describe my project's verification environment once, in its configuration, and every agent gets it.

**Why this priority**: The reviewed delivery left a platform, multi-user scoping, a timing criterion and a data-dependent scenario unverified, and this only showed in the final review. Known up front, each could have been arranged, substituted or consciously decided.

**Independent Test**: Configure a verification environment description that offers no second user account. Plan a feature with a criterion that needs two users. The plan records the need, the factory flags it at the start, the Supervisor decides it (for example, verify with one user and report the rest as not verifiable), and the dashboard and report show the flag and the decision before any package finishes.

**Acceptance Scenarios**:

1. **Given** a feature with success criteria and acceptance scenarios, **When** the Supervisor plans packages, **Then** each criterion and scenario has a verification entry: how it will be verified (automated test, manual exercise, or measurement) and what it needs.
2. **Given** a plan missing a verification entry for a criterion or scenario, **When** the Supervisor submits it, **Then** the plan is rejected, naming what is missing.
3. **Given** a verification entry whose need the environment cannot provide, **When** the plan is accepted, **Then** the gap is flagged on the dashboard and recorded for the report, and the Supervisor decides it (verify partially, substitute, or mark not verifiable with a reason) before any package that depends on it starts.
4. **Given** a repository configuration that describes the verification environment, **When** any agent starts, **Then** its brief contains that description.
5. **Given** a package brief, **When** its agents read it, **Then** it contains the verification entries for the package's requirements, including any gap decisions.

---

### User Story 3 - Reviewers and Acceptors look where defects hide (Priority: P2)

As the user, I want the default Reviewer and Acceptor instructions to point at the checks that catch real defects. Correctness against the spec comes before style. Tests must be able to fail. Test doubles must behave like what they replace. Partial failures must be handled. Data rules must hold in the store itself. Skipped tests are not passed tests. Every changed file must belong to the package. And Acceptors report what they could not exercise instead of claiming it. I can still edit these instructions per project.

**Why this priority**: The specific package-level defects in the reviewed delivery (a test double that ignored a result limit, an unhandled partial failure, a uniqueness rule the store didn't enforce, database tests that silently skipped, committed stray files) map directly onto these checks. It is cheaper than the other stories, but relies on reviewers following guidance.

**Independent Test**: Inspect the default instructions for each listed check. Then, in a scripted run, hand a Reviewer a package whose diff contains a file not named by any of the package's tasks; the review material lists that file as unplanned, and the Reviewer's verdict must address it.

**Acceptance Scenarios**:

1. **Given** the default Reviewer instructions, **When** a user reads them, **Then** they put correctness against the spec and contracts before style, and they require the checks listed in FR-030.
2. **Given** a package under review, **When** the Reviewer starts, **Then** the factory gives it the package's changed files, with every file that none of the package's tasks names marked as unplanned.
3. **Given** a package with unplanned files, **When** the Reviewer approves without addressing each one (justified, or reported as a finding), **Then** the verdict is refused, naming the unaddressed files.
4. **Given** any agent session, **When** it starts, **Then** its brief lists the repository's standards documents, found automatically or configured.
5. **Given** the default Acceptor instructions, **When** a user reads them, **Then** they require reporting what could not be exercised as not verifiable, with the reason, rather than claiming it.

---

### Edge Cases

- A run where every package is parked: there is nothing merged to review, and the feature review is skipped and noted in the report.
- A feature review finding that the Supervisor judges not worth a fix package (for example, a design choice the spec permits): the Supervisor records a decision (per 002), and the finding is reported with that decision.
- A fix package fails or is parked: the feature review is not repeated for it; its findings stay open and are reported.
- The core restarts during a feature review: the review state, its board and its round count are restored, and the review continues or restarts with a fresh session.
- A repository has no recognisable standards documents and none are configured: agents are told so, and the feature review checks consistency only.
- The verification environment description is empty: every need that isn't obviously available on the machine (for example a device, a second account) is flagged at the start.
- A task names no files, or names a folder rather than a file: changed files under a named folder count as planned; a package whose tasks name no paths at all gets every changed file listed, without the unplanned marking.
- In a queue of features, each run gets its own feature review, covering only what that run merged.

## Requirements *(mandatory)*

### Functional Requirements

#### Feature-level review

- **FR-001**: When every package of a run is merged or parked, and at least one is merged, the factory MUST start a feature review before the run can end.
- **FR-002**: The feature review MUST be done by a fresh reviewer session, separate from every package's sessions, live-watchable and named so that it is recognisable as the feature review.
- **FR-003**: The feature reviewer MUST be given the full spec, the contracts, the requirements ledger, the repository's standards documents, and the complete set of changes the run merged into the base branch.
- **FR-004**: The feature review MUST look at least for: the same concept implemented differently in different packages, inconsistent behaviour between components, code duplicated across packages, violations of the repository's documented standards and vocabulary, files unrelated to the feature, and components that must be released or deployed together.
- **FR-005**: Feature-review findings MUST be classified major or minor, recorded on a feature-level board, and MUST wake the Supervisor.
- **FR-006**: The Supervisor MUST turn every finding into a fix package or record a decision (per 002) explaining why it is not fixed. Fix packages go through the normal pipeline.
- **FR-007**: After all fix packages of a round are merged or parked, the factory MUST run the feature review again, up to a configurable number of rounds (default 2).
- **FR-008**: At the round limit, remaining minor findings MUST be recorded as residual, and remaining major findings MUST be listed in the final report. A run with a remaining major finding MUST NOT end as finished; it ends with the incomplete status.
- **FR-009**: The final report MUST include a release notes section listing components that must be released together, and any other deployment coupling the feature review or the packages' handoffs reported.
- **FR-010**: The feature review's state, board and round count MUST be stored durably and survive a core restart.

#### Verification plan

- **FR-020**: When the Supervisor plans packages, every success criterion and acceptance scenario MUST have a verification entry: the method (automated test, manual exercise or measurement) and the needs (for example a device or platform, a second user or account, authentication enabled, a running service or store, a timing measurement, specific data).
- **FR-021**: The factory MUST reject a plan that lacks a verification entry for any success criterion or acceptance scenario, naming each one.
- **FR-022**: The Supervisor MUST mark each need the environment cannot provide as a gap. Each gap MUST be shown on the dashboard from the moment the plan is accepted and recorded for the final report.
- **FR-023**: Every gap MUST be decided by the Supervisor through a recorded decision (per 002) before any package that depends on it starts: verify partially, use a named substitute, or mark the requirement not verifiable with a reason.
- **FR-024**: A requirement marked not verifiable through a gap decision counts as not verified (per 002) unless an Acceptor later verifies it after all.
- **FR-025**: Users MUST be able to describe the verification environment in free text in the per-project configuration (for example how to start dev services or emulators, which test accounts exist). Every agent's brief MUST include it.
- **FR-026**: Each package's brief MUST include the verification entries and gap decisions for the package's requirements.

#### Review and acceptance guidance

- **FR-030**: The default Reviewer instructions MUST require:
  - correctness against the spec and contracts, checked before style;
  - for every new or changed test, a judgement on whether it would fail if the behaviour were wrong;
  - test doubles that behave like what they replace in the respects the code relies on (limits, ordering, errors);
  - partial-failure handling for operations with several steps;
  - data rules enforced by the storage layer itself where the spec relies on them, tested against the real store;
  - tests skipped for missing infrastructure counted as not run, with a skipped new test as a major finding;
  - every changed file justified by the package's tasks, with an unrelated file as a major finding;
  - checks against the repository's standards documents.
- **FR-031**: The default Acceptor instructions MUST require reporting every requirement it could not exercise as not verifiable here with the reason, never as met, and MUST require recording the skipped-test counts of every test run it cites as evidence.
- **FR-032**: For each review, the factory MUST give the Reviewer the package's changed files, marking as unplanned every file that none of the package's tasks names (a file counts as named when a task names it or a folder containing it).
- **FR-033**: The factory MUST refuse an approval that leaves an unplanned file unaddressed. Each unplanned file must be either justified in the verdict or reported as a finding.
- **FR-034**: The factory MUST find the repository's standards documents automatically (agent guidance files, glossaries, constitutions and contribution guides in their usual places) and MUST let users configure the list. Every agent's brief MUST list them.
- **FR-035**: The default instructions MUST stay editable per project as today (001 FR-093). The checks in FR-030 and FR-031 are defaults, not hard-coded behaviour, except where FR-032 and FR-033 enforce them in code.

### Key Entities

- **Feature review**: One review of the whole run's merged changes. It has a round number, a reviewer session, findings, the fix packages created from them, and an outcome (clean, or findings remaining at the limit).
- **Feature-review finding**: A finding at feature level: severity, text, locations (possibly in several packages), and its resolution (fix package, or Supervisor decision).
- **Verification entry**: For one success criterion or acceptance scenario: the method, the needs, gaps among those needs, and the gap decisions.
- **Verification environment**: The user's free-text description of what is available for verifying work on this project.
- **Standards document**: A repository document that states rules agents must follow (agent guidance, glossary, constitution, contribution guide), found automatically or configured.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a scripted run where two packages implement one rule differently, the feature review reports it, and the run does not end as finished until it is fixed or decided.
- **SC-002**: Every verification gap of a run is visible on the dashboard before the first package that depends on it starts: 0 gaps first appear at acceptance time.
- **SC-003**: In a scripted run, 100% of approvals that leave an unplanned changed file unaddressed are refused.
- **SC-004**: Replaying the reviewed delivery's package-level defects as scripted review scenarios, each one maps to an explicit check in the default Reviewer or Acceptor instructions.
- **SC-005**: A feature review adds at most one extra review session per round, and the run's report shows each round's findings and their outcome.
- **SC-006**: The change works for any speckit feature on any repository, with no project-specific configuration required; the verification environment and standards list are optional.

## Assumptions

- 002-verifiable-delivery is in place: requirement identifiers, the ledger's statuses, Supervisor decisions and the incomplete run status are used here as defined there.
- The feature review uses the Reviewer role's configured model and standing instructions, plus feature-review-specific instructions; no new configurable role is added.
- Feature-review findings follow the package review rule: both major and minor findings are fixed until the round limit; at the limit minors become residual and majors make the run incomplete.
- Default round limit is 2, configurable per project and per run like the other limits.
- The Supervisor judges which needs the environment can provide, using the verification environment description and what it can observe on the machine. The factory does not probe devices or services itself.
- Task texts name the files they touch, as speckit tasks normally do. Where they don't, the unplanned-file marking degrades gracefully (see Edge Cases).
- Detecting skipped tests is left to the agents' guidance and evidence; the factory does not parse test output.
- How agents use git is unchanged.
