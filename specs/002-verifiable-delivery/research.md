# Research: Verifiable Delivery

No open technical unknowns remained after the spec's clarifications. Every decision below reuses the factory's existing mechanisms: the speckit parser style of `tasks.ts`, the run folder, the tool dispatcher, the board and the Supervisor wake-ups.

## R1. Extracting requirements from the spec

- **Decision**: A new line-based parser `src/core/spec.ts`, in the same style as `tasks.ts`. It recognises:
  - `- **FR-nnn**: text` and `- **SC-nnn**: text` items (any id that matches `^[A-Z]{2,}-\d+$` inside the bold marker, so FR and SC both work). An item's text includes its indented continuation lines (sub-bullets), up to the next item, heading or blank line followed by unindented text.
  - Acceptance scenarios: numbered items that start with `**Given**` below a `### User Story N` heading, identified as `USN-ASk` (k = the item's number).
  - Contracts: every file directly in `<feature>/contracts/`, identified as `contracts/<file name>`, with its first heading as the text.
- **Rationale**: speckit's spec template fixes these shapes. A line parser is about 40 lines, needs no dependency, and is easy to test on fixtures (Principle III, V).
- **Alternatives considered**:
  - A markdown library: a dependency for a fixed, simple shape.
  - Contract clauses as separate requirements: contract formats differ too much between projects. One requirement per file stays project-neutral; checking clauses stays with the Reviewer and Acceptor.

## R2. Where the ledger lives

- **Decision**:
  - The requirements (id, kind, text) are snapshotted into `state.json` at run start, together with a hash of `spec.md`.
  - Status reports go to a new append-only `ledger.jsonl` in the run folder.
  - A requirement's current status is computed from the ledger, the packages' states and the decisions; it is never stored.
- **Rationale**: This matches the run-folder rules: the state is small and atomic, and the logs are append-only and readable without the core. Evidence can be long, and keeping it out of `state.json` keeps state writes small.
- **Alternatives considered**: storing entries in `state.json` (it grows with every review cycle); storing them on the boards only (they are not machine-readable).

## R3. Assigning requirements at planning

- **Decision**: `plan_packages` takes `requirementIds` per package and an optional top-level `outOfScope: [{id, reason}]`. The handler rejects the plan, naming each id, when an id is unknown, or when a requirement is neither assigned nor out of scope. A requirement may be assigned to several packages. Re-planning keeps the assignments of packages that already started.
- **Rationale**: This mirrors the existing rule that every open task is in exactly one package, and fails at the same point with the same kind of error.

## R4. Requirement reports in review and acceptance

- **Decision**:
  - `review_verdict` and `complete_package` take `requirements: [{id, status: met | not_met | not_verifiable, evidence?, reason?}]`.
  - The required set is the package's `requirementIds` minus the requirements waived by a decision.
  - The handler rejects: a missing entry; `met` without evidence; `not_met` or `not_verifiable` without a reason; ids not assigned to the package.
  - In review, every `not_met` entry is added to the findings as a major finding. With the existing rule (an approval that carries findings is handled as `changes`), the work goes back to the Implementor.
  - In acceptance, `complete_package` with a `not_met` entry is rejected, with `allowedNext: ["acceptance_verdict", "request_decision"]`.
  - Every accepted report is appended to `ledger.jsonl` (role, package, attempt, time).
- **Rationale**: These are rules, so they are enforced in code (Principle I). Turning `not_met` into a finding reuses the review loop and its limits; no new state transition is needed.
- **Evidence quality**: The core checks only that evidence is present and non-trivial (at least 10 characters). Judging whether it is true stays with the agents and the feature review (spec 003).

## R5. Task reports and ticking

- **Decision**:
  - `complete_package` takes `tasks: [{id, done, reason?}]` covering every task of the package.
  - A task reported not done needs a reason and a Supervisor decision that lists it in `allowOpenTasks`.
  - `mergeIntoBase` is given only the done ids to tick.
  - The `done` flag in `state.json` is set only for those. Open tasks keep their `packageId` and gain `openReason` and `decisionId`.
  - `verify_package` checks the done tasks are ticked on the base branch, and the open ones are not.
- **Rationale**: This is the smallest change to the existing merge path. A later run of the same feature plans the unticked tasks again on its own, because they are still open in tasks.md.

## R6. Decision requests

- **Decision**:
  - New tool `request_decision` for all package roles, and the Supervisor too. It takes `{question, context, options[], packageId?, requirementIds?, taskIds?}` and returns `{requestId}`.
  - New Supervisor tool `decide` takes `{requestId?, choice, reasoning, waiveRequirements?, allowOpenTasks?}`. Without `requestId` it records a decision the Supervisor makes on its own initiative; spec 003 uses this for verification gaps.
  - Decisions are stored in `state.json` as `decisions[]`; they are small and few.
  - A request is posted to the board as kind `decision`, logged as `core.decision_requested`, and wakes the Supervisor.
  - A decision is posted to the board, logged in `actions.jsonl` (it is a Supervisor action), and sent to the requesting agent as a message of kind `decision`.
  - `briefFor` adds a "Decisions" section with every decision on the package, so a later agent of that role sees it even if the asker has ended.
  - A request that matches an open request of the same package (same question after trimming and lower-casing) returns the existing id instead of a new one.
  - Open requests are listed, with their age, in the Supervisor's status report and on the dashboard.
- **Rationale**: Clarification 1 removes any user-answer channel, so decisions are plain Supervisor actions with structured effects (waivers, open tasks) that the core can enforce. Delivering through the router reuses wake-on-message.
- **Alternatives considered**: a CLI answer command (dropped by the clarification); free-text `log_decision` only (not machine-checkable for waivers).

## R7. Ending a run

- **Decision**:
  - New run status `ended_incomplete`, with exit code `3`.
  - `finish_run` computes the status in code:
    - `ended_parked` if any package is parked, or no package can move and not all are merged;
    - else `ended_incomplete` if any task is open, any request is open, or any requirement's status is not `met` or `out_of_scope` (that is: waived, not verifiable, not met or pending);
    - else `finished`.
  - The Supervisor's `report` argument becomes the narrative. The core appends generated sections to it: Requirements, Not verified, Open tasks, Decisions made by the Supervisor, Open decision requests, and a note if `spec.md` changed since the run started.
- **Rationale**: The status and report sections follow from recorded facts, so code computes them (Principles I, II). The Supervisor still writes the explanation.

## R8. Queues and exit codes

- **Decision**: `runEach` continues after `ended_incomplete` and stops after `ended_parked`, as today. The queue's exit code is the most severe of its runs, in the order 1 (error) > 2 (parked) > 3 (incomplete) > 0.
- **Rationale**: Clarification 1 asks for autonomy. An incomplete run has merged its packages, so later features can build on them.

## R9. Backward compatibility

- **Decision**: A `state.json` from before this change has no `requirements`, `decisions` or `outOfScope`. These are read as empty. Such a run resumes with an empty ledger. Task reports are still required in completions made after the upgrade.
- **Rationale**: Resume must keep working (Principle IV) without a migration step.

## R10. Role prompts

- **Decision**: This change edits the prompts only where tool usage changes:
  - Supervisor: assigning requirements, `outOfScope`, deciding requests, waivers and open tasks.
  - Implementor and all roles: `request_decision` instead of deciding alone.
  - Reviewer and Acceptor: the requirements report.
  - Acceptor: the task report.

  Broader review guidance is spec 003.
- **Rationale**: Keeps the two changes separate, as the specs scope them.
