# Data Model: Thorough Verification

Extends [001](../001-agent-software-factory/data-model.md) and [002](../002-verifiable-delivery/data-model.md). Fields marked *(new)* are added; everything else is unchanged.

## Config *(changed)*

| Field | Type | Rules |
|---|---|---|
| maxFeatureReviewRounds | number *(new)* | Default 2. Integer ≥ 1. Flag `--max-feature-review`. |
| verification | string? *(new)* | Free text. Included verbatim in every brief. |
| standards | string[]? *(new)* | Repository-relative paths. When set, replaces auto-detection; missing files are reported by `doctor`. |

## Role *(changed)*

Adds `featureReviewer`. Its model is `models.reviewer` if set, else `defaultModel`. Its instructions are `reviewer.md` followed by `feature-review.md`. Its tools are `feature_review_read` and `feature_review_verdict`, plus `request_decision` (002).

## Agent *(changed)*

| Field | Type | Rules |
|---|---|---|
| title | string | Adds `Feature - Reviewer` and `Feature - Reviewer (round N)` for N ≥ 2. |
| round | number? *(new)* | Set only for `featureReviewer` agents. |

## FeatureReview *(new; `state.json` → `featureReviews[]`)*

| Field | Type | Rules |
|---|---|---|
| round | number | 1-based, consecutive. At most `Config.maxFeatureReviewRounds`. |
| state | enum | `running`, `done`. |
| agentId | string? | The round's `featureReviewer` session. |
| worktreePath | string | `.factory/<run>/worktrees/feature-r<round>`, a detached worktree. Removed when the round ends. |
| baseRange | string | `<baseShaAtStart>..<base head sha at round start>`. |
| startedAt / endedAt | string | |
| summary | string? | From the verdict. |
| findings | FeatureFinding[] | |
| releaseNotes | string[] | |

## FeatureFinding *(new; inside FeatureReview)*

| Field | Type | Rules |
|---|---|---|
| id | string | `R<round>-F<k>`, assigned by the core. |
| severity | enum | `major`, `minor`. |
| text | string | Required. |
| locations | string[] | `path` or `path:line`. May span packages. |
| resolvedBy | {packageId} \| {decisionId}? | Set when a fix package lists it in `fixes`, or a decided Decision lists it in `findingIds`. Every finding of a round below the limit must be resolved before the next round starts and before `finish_run`. |

## WorkPackage *(changed)*

| Field | Type | Rules |
|---|---|---|
| fixes | string[]? *(new)* | Feature-finding ids this package fixes. Allowed only for packages planned after a feature-review round. A package with `fixes` may have empty `taskIds`; any other package must have at least one task (001 rule). |

## VerificationEntry *(new; `state.json` → `verification[]`)*

| Field | Type | Rules |
|---|---|---|
| requirementId | string | Kind `success` or `scenario` (002 `Requirement.kind`). Exactly one entry for each such requirement that is not out of scope. |
| method | enum | `test`, `manual`, `measurement`. |
| needs | string[] | What verification requires. May be empty. |
| gaps | string[] | A subset of `needs` the environment cannot provide. |
| gapDecisionId | string? | Required before any package assigned this requirement can start, when `gaps` is not empty. |

## Decision *(changed, from 002)*

| Field | Type | Rules |
|---|---|---|
| findingIds | string[] *(new)* | Feature findings this decision resolves without a fix. |
| gapRequirementIds | string[] *(new)* | Requirements whose verification gaps this decision settles. Each must have a non-empty `gaps`. |

## Handoff *(changed)*

`handoff_to_review` adds an optional `releaseNotes` (string). It is stored on the attempt as `Attempt.releaseNotes` *(new)*.

## Review material *(computed, not stored)*

`changedFiles: [{path, planned: boolean}]` is computed when a handoff is routed to the Reviewer (research.md R7). Its `planned` flags are omitted entirely when the package names no paths.

## Derived: run end status *(changes to 002)*

The `ended_incomplete` conditions add: the last feature-review round reached `maxFeatureReviewRounds` with an unresolved `major` finding. `finish_run` is rejected (not ended) while a feature-review round is due or running, or while a finding of a round below the limit is unresolved.

## State transitions *(new)*

| From | Trigger | Guard | To / effect |
|---|---|---|---|
| (none) | any package becomes merged or parked | trigger of research.md R2 holds | FeatureReview `running`: worktree created, `featureReviewer` launched |
| running | `feature_review_verdict` | caller is the round's agent | `done`: findings stored with ids, board written, agent terminated, worktree removed, Supervisor woken |
| planned package | `start_attempt` | every assigned requirement with gaps has `gapDecisionId` | in_progress (001). Otherwise rejected, `allowedNext: decide` |
