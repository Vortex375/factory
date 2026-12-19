# Contract delta: Run Folder

Changes to [001 contracts/run-folder.md](../../001-agent-software-factory/contracts/run-folder.md).

```text
.factory/<run-id>/
├── state.json      # adds requirements[], outOfScope[], decisions[], specHash; packages[].requirementIds; tasks[].openReason/decisionId
├── ledger.jsonl    # NEW: one LedgerEntry per line, append-only (data-model.md)
└── report.md       # narrative + generated sections (below)
```

## `report.md`

The Supervisor's `finish_run` narrative comes first. The core then appends these sections, in this order, and leaves out any that would be empty:

1. **Outcome**: the status (`finished`, `ended_incomplete`, `ended_parked`), with one line per reason it isn't `finished`.
2. **Requirements**: a table with id, kind, status (derived), packages, and the latest evidence or reason, shortened to one line. Every requirement appears.
3. **Not verified**: each `not_verifiable` requirement, with its package, the role that reported it and the full reason.
4. **Open tasks**: each open task, with its package, reason and decision id.
5. **Decisions made by the Supervisor**: each decided Decision, with its id, package, question, options, choice, reasoning, waivers and open tasks.
6. **Open decision requests**: each request still open, with its age.
7. **Spec changed**: present only when `spec.md`'s hash differs from `specHash`.

## `actions.jsonl` *(new entries)*

- `core.decision_requested`: `{decisionId, packageId, role}`. Written by the core.
- `decide`: a normal Supervisor action, with `details` carrying the decision.
- `core.warning`: `{reason: "spec has no requirement identifiers"}`, written once at run start when the ledger is empty.
