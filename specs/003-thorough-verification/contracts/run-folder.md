# Contract delta: Run Folder

Changes to [001](../../001-agent-software-factory/contracts/run-folder.md) and [002](../../002-verifiable-delivery/contracts/run-folder.md).

```text
.factory/<run-id>/
├── state.json            # adds featureReviews[], verification[]; packages[].fixes; attempts[].releaseNotes
├── boards/FEATURE.md     # NEW: feature-review board (verdicts, findings, how each was resolved)
└── worktrees/feature-r<N>/  # NEW, transient: detached read-only worktree for round N
```

## `report.md` *(generated sections added after 002's)*

- **Feature review**: one block per round, with its summary and each finding (id, severity, text, locations, resolved by package or decision). Unresolved findings after the last round are listed as residual: majors first.
- **Verification gaps**: each requirement with gaps, the gaps and the Supervisor's decision.
- **Release notes**: each note, with its source (package and attempt, or feature-review round).
- **Standards documents**: the list given to agents.

The **Outcome** section adds a reason line when the last round left unresolved majors.

## `actions.jsonl` *(new core entries)*

- `core.feature_review_started`: `{round, baseRange}`.
- `core.feature_review_done`: `{round, findings: count by severity}`.
