# Implementation Plan: Thorough Verification

**Branch**: `003-thorough-verification` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/003-thorough-verification/spec.md`

**Depends on**: [002-verifiable-delivery](../002-verifiable-delivery/plan.md) (requirements, ledger, decisions, `ended_incomplete`).

## Summary

The factory catches what package-level review can't see, and finds verification gaps before the work depends on them:

- **Feature review.** After every package has merged or parked, the core starts a feature review: a fresh `featureReviewer` session, in a detached read-only worktree of the base branch, that reviews the whole feature against the spec, contracts and the repository's standards documents. Its findings must each be resolved by a fix package (a package without tasks that goes through the normal pipeline) or by a Supervisor decision. A new round runs after fixes merge, up to `maxFeatureReviewRounds` (default 2). Majors left at the limit make the run `ended_incomplete`.
- **Verification plan.** `plan_packages` must carry a verification entry (method, needs, gaps) for every success criterion and acceptance scenario. Packages that depend on a gap can't start until the Supervisor decides it. Gaps show on the dashboard from planning on.
- **Sharper guidance.** The core lists changed files as planned or unplanned at handoff, and a Reviewer approval must address every unplanned one. Briefs carry the standards documents and the `verification` environment text. The Reviewer and Acceptor prompts get the FR-030/FR-031 checks, and a new `feature-review.md` prompt holds the feature-review checklist.
- **Release notes** from handoffs and the feature review go into the report.

See [research.md](./research.md).

## Technical Context

**Language/Version**: TypeScript on Node.js ≥ 22.19 through type stripping (erasable syntax only), as in 001.

**Primary Dependencies**: unchanged. No new dependency.

**Storage**: the run folder:
- `state.json` gains `featureReviews`, `verification`, `WorkPackage.fixes` and `Attempt.releaseNotes`;
- a new `boards/FEATURE.md`;
- a transient worktree `worktrees/feature-r<N>`;
- `report.md` gains generated sections.

**Testing**: `node:test` + `node:assert` against `FakeHost` and temporary git repos. One live smoke run (quickstart §2–§4).

**Target Platform**: Linux, single machine, as in 001.

**Project Type**: CLI with a long-running local core, a pi extension and a local dashboard, as in 001.

**Performance Goals**:
- the changed-file list is computed once per handoff (one `git diff --name-only`);
- the feature review starts within one scheduler tick after the last package merges or parks;
- gaps are visible on the dashboard within 5 s of the plan.

**Constraints**:
- rules enforced in code (Principle I);
- the feature reviewer never writes to the base branch: it gets a detached worktree and has no merge tool;
- no probing of devices or services;
- no parsing of test output (spec Assumptions).

**Scale/Scope**: up to 2 rounds by default, and a few fix packages per round. About +500 lines of core code plus tests, and about 150 lines of prompts.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Deterministic policy | These rules are code, not prompts: when the feature review runs, the round limit, resolving every finding before the next round or the end, verification-plan coverage, the start gate on undecided gaps, and approval addressing every unplanned file. Agents judge only what is a finding, whether a gap exists, and whether a justification is good. | Pass |
| II. Observable | The feature reviewer is a T3 thread titled `Feature - Reviewer[ (round N)]`. `boards/FEATURE.md`, gaps and findings are in `state.json`, on the dashboard and in `report.md`. Every core step is logged. | Pass |
| III. Off-the-shelf first | No dependency. A worktree comes from `git worktree add --detach`, and changed files from `git diff --name-only`. Fix packages reuse the whole pipeline, and the feature reviewer reuses the Reviewer's prompt and model. | Pass |
| IV. Never lose work | The feature reviewer gets a detached worktree. The user's checkout and the base branch are never touched by it. Fix packages merge through the existing safe path. | Pass |
| V. Testable without LLMs | Trigger, round lifecycle, coverage, start gate, file marking and standards detection are handler or pure logic, tested against FakeHost. | Pass |

**Post-design re-check (after Phase 1)**: still passes. The only new role has two tools. It adds no process, network exposure or dependency.

## Project Structure

### Documentation (this feature)

```text
specs/003-thorough-verification/
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1: deltas to 001/002
│   ├── factory-tools.md
│   ├── run-folder.md
│   ├── config.md
│   └── dashboard.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── cli.ts                  # --max-feature-review; doctor: standards paths; status lines
├── core/
│   ├── types.ts            # Role featureReviewer; FeatureReview, FeatureFinding, VerificationEntry; Config, WorkPackage.fixes, Attempt.releaseNotes, Decision fields
│   ├── config.ts           # defaults, standards auto-detection, models.featureReviewer fallback
│   ├── titles.ts           # "Feature - Reviewer[ (round N)]"
│   ├── featureReview.ts    # NEW: trigger check, round start/finish (worktree, brief), finding resolution state
│   ├── files.ts            # NEW: path extraction from tasks/findings, planned/unplanned marking
│   ├── git.ts              # addDetachedWorktree, changedFiles
│   ├── router.ts           # resolve featureReviewer by round instead of package attempt
│   ├── scheduler.ts        # call the feature-review trigger after package changes
│   ├── schemas.ts          # new tools/params; ROLE_TOOLS featureReviewer
│   ├── watchdog.ts         # status report: featureReview, verificationGaps
│   ├── dashboard.ts        # snapshot additions
│   ├── report.ts           # (002) feature review, gaps, release notes, standards sections; residual majors in endStatus
│   └── tools/
│       ├── featureReviewer.ts  # NEW: feature_review_read, feature_review_verdict
│       ├── implementor.ts      # releaseNotes; changedFiles in the handoff message
│       ├── reviewer.ts         # unplannedFiles rule
│       ├── common.ts           # package_status changedFiles
│       └── supervisor.ts       # plan_packages verification + fixes; start_attempt gap gate; decide findingIds/gapRequirementIds; briefFor sections; finish_run gate
├── extension/index.ts      # accept role featureReviewer (no other change expected)
└── dashboard/index.html    # Verification gaps, Feature review
prompts/
├── feature-review.md       # NEW
├── reviewer.md             # FR-030 checks
├── acceptor.md             # FR-031
└── supervisor.md           # verification plan, gaps, findings, fix packages
scripts/make-sample-repo.sh # adds AGENTS.md to the sample repo
tests/
├── unit/                   # files.test.ts, featureReview.test.ts, config standards, supervisor/reviewer tool additions
└── integration/            # thorough-verification.test.ts: plan with gaps → packages → feature review → fix package → round 2 → end
```

**Structure Decision**: the single-package layout from 001. There are three new modules, each with one concern:
- `featureReview.ts`: round lifecycle, called from the scheduler, `finish_run` and the tools;
- `files.ts`: file marking, called from the handoff and `package_status`;
- `tools/featureReviewer.ts`: the new role's handlers, matching the one-file-per-role layout.

## Complexity Tracking

No constitution violations to justify.
