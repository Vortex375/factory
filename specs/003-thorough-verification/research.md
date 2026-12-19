# Research: Thorough Verification

Builds on [002 research](../002-verifiable-delivery/research.md): requirement ids and kinds, `ledger.jsonl`, `run.decisions` with `decide`, and `report.endStatus`. No open technical unknowns remained.

## R1. Who does the feature review

- **Decision**:
  - A new role, `featureReviewer`, with its own tool set and session title `Feature - Reviewer`, plus ` (round N)` from round 2 on.
  - It uses the Reviewer's model (`models.reviewer`, else the default) and the instructions in `prompts/reviewer.md`, followed by `prompts/feature-review.md`. Both files can be overridden per project, as today.
  - The router resolves the `featureReviewer` agent from the current feature-review round instead of from a package attempt.
- **Rationale**: The feature review never implements, merges or counts against package capacity. A pseudo-package would need special cases in scheduling, capacity, merging and verification. A role whose only tools are reading and one verdict keeps the pipeline rules intact (Principle I). The title follows the `<id> - <Role>` convention (Principle II).
- **Alternatives considered**:
  - A reserved package id `FEATURE`: rejected for the special cases above.
  - Reusing a package's Reviewer: it isn't fresh and only knows one package.

## R2. When the feature review runs

- **Decision**: After every package change (merge, park, cleanup), the core checks the trigger in code:
  - all packages are `merged` or `parked`;
  - at least one is `merged`;
  - no round is running;
  - either no round has run yet, or every fix package of the last round is merged or parked;
  - fewer than `maxFeatureReviewRounds` rounds have run (default 2).

  When it holds, the core:
  - creates a **detached, read-only worktree** at the base branch's head under `.factory/<run>/worktrees/feature-r<N>`. It has no branch, so nothing is merged from it;
  - launches the feature reviewer with a brief: the spec path, the contracts, the requirements ledger summary, the standards documents, the verification environment, the range `baseShaAtStart..<base head>` and the list of the run's `factory: merge` commits.

  `finish_run` is rejected while a round is due or running.
- **Rationale**: The trigger is a rule, so it is enforced in code, not left to the Supervisor remembering it. A detached worktree gives the reviewer a stable view without touching your checkout (Principle IV).
- **Edge**: If every package is parked, no round runs, and the report says so.

## R3. Feature-review findings and fix packages

- **Decision**:
  - The feature reviewer calls `feature_review_verdict {summary, findings: [{severity, text, locations[]}], releaseNotes?: string[]}`. The core assigns finding ids `R<round>-F<k>`, records them in the round, writes the feature board `boards/FEATURE.md`, terminates the reviewer session, removes the worktree, and wakes the Supervisor.
  - **Below the round limit**, every finding (major and minor, per spec Assumptions) must be resolved:
    - by a **fix package**: `plan_packages` accepts packages with `fixes: [findingIds]` and empty `taskIds`; their brief quotes the findings;
    - or by a decision: `decide` with `findingIds`.

    The next round cannot start, and `finish_run` is rejected, while a finding of the last round is unresolved.
  - **At the limit**, unresolved minor findings are residual (reported). Unresolved major findings make the run `ended_incomplete`, which extends 002's `endStatus`.
- **Rationale**: Fix packages reuse the entire pipeline: review, acceptance, the ledger and merge. Only planning learns a package kind without tasks.

## R4. Release notes

- **Decision**: An optional `releaseNotes` string on `handoff_to_review` (the Implementor), and `releaseNotes[]` on `feature_review_verdict`. Both are stored, and `report.ts` adds a "Release notes" section that lists them with their source.
- **Rationale**: Release coupling is often known best by the Implementor. The feature reviewer catches the rest.

## R5. Verification plan

- **Decision**:
  - `plan_packages` takes `verification: [{requirementId, method: "test" | "manual" | "measurement", needs: string[], gaps: string[]}]`.
  - It must contain one entry for every requirement of kind `success` or `scenario`, except those out of scope. Missing ones are named in the rejection.
  - `gaps` must be a subset of `needs`.
  - Gaps go into `run.verification` and are shown on the dashboard as soon as the plan is accepted.
  - `decide` takes `gapRequirementIds: string[]` to record a gap decision.
  - `start_attempt` is rejected for a package that has an assigned requirement with an undecided gap. `allowedNext` is `decide`.
  - The package brief adds a "Verification" section with its requirements' entries and gap decisions.
- **Rationale**: Gaps become visible at planning and are decided before work depends on them, enforced at the one place work starts (Principle I). Whether a need is available stays the Supervisor's judgement (spec Assumptions); the factory doesn't probe devices or services.
- **Not verifiable outcome**: no special status. The Acceptor still reports every requirement (002). A requirement whose gap decision was "not verifiable" is expected to be reported `not_verifiable` with that reason, and counts as not verified unless the Acceptor verifies it after all (spec FR-024).

## R6. Verification environment and standards documents

- **Decision**: Two new optional config keys:
  - `verification` (a free-text string);
  - `standards` (paths that replace the auto-detected list).

  Auto-detection looks for these files and keeps the ones that exist: `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `.specify/memory/constitution.md`, `.github/copilot-instructions.md`, `docs/CONTRIBUTING.md`.

  Every brief (Supervisor, package roles, feature reviewer) adds "Verification environment" (when set) and "Standards documents" (the list, or "none found").
- **Rationale**: The list covers the conventional homes of project rules across ecosystems, and configuration covers everything else. Both stay project-neutral.

## R7. Unplanned files

- **Decision**:
  - When the core routes a handoff to the Reviewer, it computes `git diff --name-only <base>...HEAD` in the worktree.
  - A file is **planned** when any task of the package names it, or names a folder that contains it. Fix packages use their findings' `locations` instead of tasks.
  - Paths named in a task's text are collected from tokens in backticks, and from tokens that contain `/` or end in a file extension.
  - When the package names no paths at all, every changed file is listed, but none is marked (spec edge case).
  - The list is part of the handoff message and of `package_status`.
  - `review_verdict` takes `unplannedFiles: [{path, justification}]`. An `approve` is rejected when an unplanned file is neither justified there nor named in a finding's `location`. The rejection names each file.
- **Rationale**: The rule ("every unplanned file is addressed") is checkable in code. Whether a justification is good stays with the Reviewer. Path extraction is heuristic but conservative: a missed path only adds a file to the list.

## R8. Guidance changes

- **Decision**:
  - Rewrite the "What to check" section of `prompts/reviewer.md` to the FR-030 list, in that order, with correctness first.
  - Add to `prompts/acceptor.md` the FR-031 rules: report what you couldn't exercise as not verifiable; record skipped-test counts in the evidence.
  - Add a new `prompts/feature-review.md` with the FR-004 checklist and the verdict format.
  - Extend `prompts/supervisor.md` with: the verification plan and gaps, gap decisions, resolving every feature-review finding, and fix packages.
- **Rationale**: These are judgement aids, so they belong in prompts (Principle I). The checkable parts are enforced through R5 and R7.

## R9. Configuration and resume

- **Decision**:
  - Add `maxFeatureReviewRounds` (default 2), with a `--max-feature-review <n>` flag.
  - `run.featureReviews`, `run.verification` and `WorkPackage.fixes` default to empty when an older `state.json` is loaded.
  - A run resumed mid-round re-adopts or relaunches the feature reviewer, like any other agent.
- **Rationale**: This follows the 001/002 patterns for limits and resume.
