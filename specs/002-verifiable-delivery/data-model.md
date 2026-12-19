# Data Model: Verifiable Delivery

This change extends the entities in [001 data-model.md](../001-agent-software-factory/data-model.md). Times are ISO-8601 UTC strings. Fields marked *(new)* are added; everything else is unchanged.

## Requirement *(new; in `state.json` → `requirements[]`)*

| Field | Type | Rules |
|---|---|---|
| id | string | `FR-001`, `SC-002`, `US1-AS2` or `contracts/<file>`. Unique within the run; a duplicate refuses the run start (spec FR-002). |
| kind | enum | `functional`, `success`, `scenario`, `contract`. |
| text | string | Exact text from the spec, including continuation lines. For a contract, its first heading. |
| story | string? | `US1`… for scenarios. |

Snapshotted at run start and never re-read during the run (spec edge case "spec edited while a run is in progress").

## Run *(changed)*

| Field | Type | Rules |
|---|---|---|
| status | enum | Adds `ended_incomplete` to the 001 statuses. |
| requirements | Requirement[] *(new)* | See above. Empty for specs without identifiers, and for runs started before this change. |
| outOfScope | {id, reason}[] *(new)* | Set at planning. `reason` is required. |
| decisions | Decision[] *(new)* | See below. |
| specHash | string *(new)* | SHA-256 of `spec.md` at run start. The report notes when it differs at the end. |

## WorkPackage *(changed)*

| Field | Type | Rules |
|---|---|---|
| requirementIds | string[] *(new)* | Set by `plan_packages`. Every requirement is in at least one package's list, or in `outOfScope`. A requirement may be in several lists. |

## Task *(changed)*

| Field | Type | Rules |
|---|---|---|
| done | boolean | Now set only for tasks reported done at completion (no longer for every task of a merged package). |
| openReason | string? *(new)* | Set when a merged package's completion reported the task not done. |
| decisionId | string? *(new)* | The decision that allowed the task to stay open. Required together with `openReason`. |

## LedgerEntry *(new; one JSON line in `ledger.jsonl`)*

| Field | Type | Rules |
|---|---|---|
| at | string | |
| requirementId | string | Must be assigned to `packageId`. |
| packageId | string | |
| attempt | number | |
| role | enum | `reviewer` or `acceptor`. |
| status | enum | `met`, `not_met`, `not_verifiable`. |
| evidence | string? | Required for `met`, at least 10 non-whitespace characters. |
| reason | string? | Required for `not_met` and `not_verifiable`. |

Entries are append-only. Entries from earlier attempts stay as history.

## Decision *(new; in `state.json` → `decisions[]`)*

| Field | Type | Rules |
|---|---|---|
| id | string | `D001`, `D002`… in creation order. |
| packageId | string? | Absent for run-level questions. |
| raisedBy | {role, agentId}? | Absent for a decision the Supervisor made on its own initiative. |
| question | string | |
| context | string | |
| options | string[] | May be empty. |
| requirementIds | string[] | Requirements the question affects. |
| taskIds | string[] | Tasks the question affects. |
| state | enum | `open` or `decided`. |
| raisedAt | string | |
| choice | string? | Set when decided. |
| reasoning | string? | Required when decided. |
| decidedAt | string? | |
| waiveRequirements | string[] | Only ids in `requirementIds` or assigned to `packageId`. Set only by the Supervisor. |
| allowOpenTasks | string[] | Only tasks of `packageId`. Set only by the Supervisor. |
| duplicateOf | string? | Set instead of creating a new open request when the same question is already open for the same package. |

## Derived: requirement status *(computed, never stored)*

For each requirement, in this order:

1. `out_of_scope` if it is in `run.outOfScope`.
2. `waived` if a decided Decision lists it in `waiveRequirements`.
3. For each package the requirement is assigned to, take the latest Acceptor entry of the package's merged attempt:
   - `met` only if every such package reports met;
   - `not_verifiable` if at least one reports not verifiable and none reports not met;
   - `pending` if some package is not merged yet, or has no entry.

`not_met` can't occur for a merged package, because completion rejects it.

## Derived: run end status *(computed by `finish_run`)*

```
any package parked, or (no package can move and not all merged)  → ended_parked   (exit 2)
else any task open, any decision open, or
     any requirement status ∉ {met, out_of_scope}                  → ended_incomplete (exit 3)
else                                                                → finished       (exit 0)
```

## State transitions *(changes to 001)*

| From | Trigger | Guard | To / effect |
|---|---|---|---|
| reviewing | `review_verdict` (any verdict) | requirements report complete and well-formed | `not_met` entries become major findings, then the 001 rules apply. Otherwise the call is rejected. |
| accepting | `complete_package` | requirements report complete, with no `not_met`; task report complete, and every not-done task allowed by a decided Decision | merge with only the done tasks ticked. Otherwise the call is rejected and nothing is merged. |
| decision `open` | `decide` (Supervisor) | `reasoning` set; waivers and open tasks within scope | `decided`. Effects: a board entry, delivery to the asker, and a wake for nothing else. |
