# Contract delta: Factory Tools

Changes to [001 contracts/factory-tools.md](../../001-agent-software-factory/contracts/factory-tools.md). Result shape, logging and role checks are unchanged. A rejected call never changes state and names every problem it found.

**Requirement report** (used by `review_verdict` and `complete_package`):

```
requirements: [{ id: string, status: "met" | "not_met" | "not_verifiable", evidence?: string, reason?: string }]
```

- Must contain exactly one entry for each requirement assigned to the package, minus requirements waived by a decided Decision. An entry for a waived requirement is allowed. An entry for a requirement not assigned to the package is rejected.
- `met` needs `evidence` with at least 10 non-whitespace characters: a test name, `file:line`, a command and its output, or steps and the observed result.
- `not_met` and `not_verifiable` need a `reason`.
- Accepted entries are appended to `ledger.jsonl`.

## All roles, Supervisor included

| Tool | Params | Effect |
|---|---|---|
| `request_decision` *(new)* | `question`, `context`, `options?: string[]`, `packageId?` (package roles: always their own package), `requirementIds?`, `taskIds?` | **[board]** kind `decision`. Records an open Decision and returns `{requestId}`. If the same question (after trimming and lower-casing) is already open for the package, it returns that request's id with `duplicateOf`. Logs `core.decision_requested` and wakes the Supervisor. The caller continues or waits; the decision arrives as a message of kind `decision`. |

## Reviewer

| Tool | Params | Change |
|---|---|---|
| `review_verdict` | adds `requirements` (required when the package has requirements) | Validates the report first. Each `not_met` entry becomes a major finding: `[REQ <id>] <reason>`. The 001 and approve-with-findings rules then apply unchanged. |

## Acceptor

| Tool | Params | Change |
|---|---|---|
| `complete_package` | adds `requirements` (required when the package has requirements) and `tasks: [{id, done: boolean, reason?}]` (always required) | Rejected before any merge when the requirement report is incomplete or contains `not_met` (`allowedNext: acceptance_verdict, request_decision`), or when the task report: misses a task of the package, gives a not-done task without a `reason`, or has a not-done task that no decided Decision lists in `allowOpenTasks` (`allowedNext: acceptance_verdict, request_decision`). On merge, only done tasks are ticked. The result adds `{ticked: string[], open: string[]}`. |

## Supervisor

| Tool | Params | Change |
|---|---|---|
| `plan_packages` | each package adds `requirementIds: string[]`; top level adds `outOfScope?: [{id, reason}]` | Also rejected when a requirement id is unknown, when a requirement is neither assigned nor out of scope (each one is named), or when an out-of-scope entry has no reason. Packages that already started keep their assignments. |
| `decide` *(new)* | `requestId?`, `choice`, `reasoning`, `waiveRequirements?: string[]`, `allowOpenTasks?: string[]`, `packageId?` (required without `requestId` when waivers or open tasks are given) | **[board]** kind `decision`. With `requestId`: the request must be open. It becomes `decided` and the decision is sent to the asking agent, or, if that agent has ended, to its role's next agent through the brief. Without `requestId`: records a decision on the Supervisor's own initiative. Waivers must name requirements assigned to the package (or in the request). Open tasks must be tasks of the package. Logged in `actions.jsonl`. |
| `status_report` | — | Adds `openDecisions: [{id, packageId, question, ageMinutes}]`. |
| `verify_package` | — | Checks that tasks reported done are ticked on the base branch and that tasks reported open are not, instead of requiring every task to be ticked. |
| `finish_run` | `report` (narrative) | The core computes the end status (data-model § run end status). It writes `report.md` as the narrative plus the generated sections ([run-folder.md](./run-folder.md)). The result's `status` is `finished`, `ended_incomplete` or `ended_parked`. |

## Brief *(changed)*

Every package brief adds:
- **Requirements**: the exact text of each assigned requirement, with its id. Contract requirements show the file path to read.
- **Decisions**: every decided Decision on the package, with its choice, reasoning, waivers and open tasks.
