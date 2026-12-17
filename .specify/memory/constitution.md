# Agent Software Factory Constitution

## Core Principles

### I. Deterministic Policy, Agent Judgement

The factory's rules MUST be enforced by code, never left to an agent's discretion. These rules are:

- message routing and pipeline order (Implementor → Reviewer → Acceptor);
- one agent per role per work package attempt, and exactly one Supervisor;
- limits: parallel work packages, review and acceptance cycles, attempts;
- merge preconditions and the merge lock.

Agents decide only what requires judgement: how to group tasks, how to implement, review
findings, acceptance verdicts, the cause of a failure, and the guidance for a retry. A factory
tool MUST reject a call that would break a rule and tell the agent the allowed next steps.

**Rationale**: The prototype's main lesson. Its brittle parsing of JSON from agents' replies and
LLM-enforced process failed in the same way repeatedly. Code doesn't forget the rules.

### II. Observable by Default

- Every agent session MUST be live-watchable in T3 Code, with the name
  "<work package id> - <Role>" (or "Supervisor").
- Every inter-agent message, handoff, verdict and Supervisor action MUST be recorded with time,
  actor, work package and reason.
- All run state MUST be readable from files in the run folder without the factory running.
- A feature that would hide agent activity from T3 Code or the logs MUST NOT be merged.

**Rationale**: The factory runs unattended for hours. The user's trust, and the Supervisor's
ability to diagnose failures, depend on seeing what happened and why.

### III. Off-the-Shelf First, Minimal Custom Code

- Reuse before building: pi (harness and dev tools), T3 Code (session hosting, viewing, message
  delivery), git (worktrees, merges), speckit (task source), pi-subagents (sub-agents).
- Custom code is limited to: the factory core, the factory pi extension, role prompts, the
  dashboard and the CLI.
- Prefer Node built-ins over packages. Every new runtime dependency MUST be justified in the
  plan's Complexity Tracking.
- No abstraction without a second real implementation.

**Rationale**: Every line of custom orchestration code has to be maintained against fast-moving
upstreams (pi, T3 Code). The less we own, the less breaks.

### IV. Never Lose Work

- The factory MUST NOT discard, overwrite or reset uncommitted changes in the user's checkout.
- Nothing is merged into the base branch without a recorded review approval and acceptance
  approval for the exact state being merged. Merges happen one at a time, after the package
  branch has been updated from the base branch.
- Run state MUST be durable and written atomically. A factory restart MUST resume without
  redoing merged work or losing progress.
- Abandoned or parked branches, transcripts and message boards are kept, not deleted.

**Rationale**: An unattended factory that destroys work, or merges unchecked code, costs more
than it saves.

### V. Testable Without LLMs

- The core's logic MUST be covered by automated tests that run without any LLM or T3 Code:
  - package and attempt state machine;
  - scheduling and dependencies;
  - stuck and crash detection;
  - routing validation;
  - limits;
  - merge preconditions;
  - resume after restart.

  These tests run against a fake session host, using `node:test`.
- Each release MUST also pass one end-to-end smoke run on a throwaway repository with a real
  model. That run delivers at least two work packages through the full pipeline.
- A bug fix MUST add the smallest test that fails without the fix.

**Rationale**: LLM runs are slow, costly and non-deterministic. The rules from Principle I are
only trustworthy if they can be checked quickly and repeatedly.

## Technology & Operational Constraints

- **Language/runtime**: TypeScript on Node.js ≥ 22.19. Run TypeScript directly through type
  stripping, or pi's loader for the extension. No build step unless one is justified.
- **State**: the core process is the single writer, using:
  - JSON for state, written atomically;
  - append-only JSONL for the action and message logs;
  - markdown for message boards.

  All of it lives in the git-ignored run folder. A database requires a justification in
  Complexity Tracking.
- **Platform**: pi is the agent harness and T3 Code hosts every agent session. The factory MUST
  NOT run agent sessions T3 Code can't see.
- **Network exposure**: the dashboard and the core's local interfaces bind to 127.0.0.1 or a
  Unix socket only. The dashboard is read-only.
- **Scope**: one machine, one repository and one speckit feature per run.

## Development Workflow & Quality Gates

- The factory is built with speckit: specify → (clarify) → plan → tasks → implement.
- Every plan MUST pass the Constitution Check against Principles I–V before Phase 0 research,
  and again after Phase 1 design. Violations MUST be listed in Complexity Tracking with the
  simpler alternative that was rejected and why.
- Changes are reviewed for adherence to these principles, in particular rules enforced only in
  prompts (I), activity that can't be seen (II), unjustified dependencies (III), and destructive
  git operations (IV).
- The core's tests (Principle V) MUST pass before any merge. Merges that change agent-facing
  tools or role prompts MUST also pass the smoke run.

## Governance

- This constitution overrides other project practices and guidance. Where they conflict, it
  wins.
- **Amendments**: a change to this file, merged after review, with a Sync Impact Report and a
  version bump.
  - MAJOR: a principle is removed or redefined incompatibly.
  - MINOR: a principle or section is added, or guidance is materially expanded.
  - PATCH: wording or clarifications.
- **Compliance**: every `/speckit-plan` Constitution Check and every review verifies compliance.
  Runtime agent guidance lives in AGENTS.md and MUST NOT contradict this constitution.

**Version**: 1.0.0 | **Ratified**: 2026-12-17 | **Last Amended**: 2026-12-17
