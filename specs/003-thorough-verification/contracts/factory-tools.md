# Contract delta: Factory Tools

Changes to [001](../../001-agent-software-factory/contracts/factory-tools.md) and [002](../../002-verifiable-delivery/contracts/factory-tools.md) factory-tools contracts. Result shape, logging and role checks are unchanged.

## Feature reviewer *(new role `featureReviewer`)*

| Tool | Params | Effect |
|---|---|---|
| `feature_review_read` | — | Returns the round's brief: the spec and contract paths, the requirement statuses, the standards documents, the verification environment, the base range, the run's merge commits, and the findings of earlier rounds with how each was resolved. |
| `feature_review_verdict` | `summary`, `findings: [{severity: major\|minor, text, locations: string[]}]`, `releaseNotes?: string[]` | **Precondition:** the caller is the running round's agent. **Effect:** stores the findings with ids `R<round>-F<k>`, writes `boards/FEATURE.md`, marks the round `done`, terminates the session, removes the worktree, and wakes the Supervisor. Returns the finding ids. |
| `request_decision` | (002) | `packageId` is absent; the request is run-level. |

## Implementor

| Tool | Params | Change |
|---|---|---|
| `handoff_to_review` | adds `releaseNotes?: string` | Stored on the attempt. The handoff message to the Reviewer now includes `changedFiles` (data-model § Review material). |

## Reviewer

| Tool | Params | Change |
|---|---|---|
| `review_verdict` | adds `unplannedFiles?: [{path, justification}]` | An `approve` is rejected when any changed file marked unplanned is neither in `unplannedFiles` with a non-empty justification nor named in a finding's text. Every such file is named. `allowedNext: review_verdict`. |

## All package roles

| Tool | Change |
|---|---|
| `package_status` | Adds `changedFiles` for the current attempt (computed on call). |

## Supervisor

| Tool | Params | Change |
|---|---|---|
| `plan_packages` | top level adds `verification: [{requirementId, method, needs, gaps}]` (required when the run has success or scenario requirements); packages add `fixes?: string[]` | Rejected when: a success or scenario requirement that is not out of scope has no entry, or has more than one; `method` is not one of `test`, `manual`, `measurement`; `gaps` is not a subset of `needs`; a `fixes` id is not a finding of the last done round; a package has neither tasks nor `fixes`. Each problem is named. A re-plan may add fix packages and may update verification entries that have no gap decision yet. |
| `start_attempt` | — | Also rejected when the package has an assigned requirement whose verification entry has gaps but no `gapDecisionId`. `allowedNext: decide`. |
| `decide` | adds `findingIds?: string[]`, `gapRequirementIds?: string[]` | `findingIds` must be unresolved findings of the last done round; it marks them resolved by this decision. `gapRequirementIds` must have non-empty gaps; it sets `gapDecisionId`. |
| `status_report` | — | Adds `featureReview: {round, state, unresolved: [ids]}` and `verificationGaps: [{requirementId, gaps, decided}]`. |
| `finish_run` | — | Also rejected while a feature-review round is due or running, or while a finding of a round below the limit is unresolved. `allowedNext` names the next step: `plan_packages` (fix packages), `decide`, or waiting for the round. |

## Briefs *(changed)*

All briefs (Supervisor, package roles, feature reviewer) add:
- **Verification environment**: the `verification` config text, when set.
- **Standards documents**: the configured or detected paths, or `none found`.

Package briefs also add a **Verification** section: method, needs, gaps and gap decision for each assigned success or scenario requirement. Fix-package briefs quote their findings, with locations, in place of tasks.
