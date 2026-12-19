# Data Model: Agent Software Factory

All state lives in the run folder `<repo>/.factory/<run-id>/`, where `<run-id>` is the feature directory's name, e.g. `001-user-auth`. The core process is the only writer. The file layout and formats are in [contracts/run-folder.md](./contracts/run-folder.md).

Notation:
- `?` means the field is optional.
- Times are ISO-8601 UTC.
- IDs are strings.

## Run

| Field | Type | Notes |
|---|---|---|
| id | string | Feature directory name. One active run per feature directory. |
| featureDir | path | Relative to the repo root. |
| repoRoot | path | Absolute path of the user's checkout. |
| baseBranch | string | The branch checked out when the run first started. |
| baseShaAtStart | sha | |
| status | enum | `running`, `paused_host` (T3 unreachable), `stopping`, `stopped`, `finished`, `ended_parked` |
| config | Config | Effective configuration, frozen at each start. Per-run overrides are applied on top. |
| startedAt / endedAt? | time | |
| t3 | object | `{ projectId, groupId, providerInstance }` |
| supervisorAgentId? | id | The current Supervisor. Exactly one at a time (FR-003). |
| tasks | Task[] | Parsed from tasks.md at the first start (snapshot). |
| packages | WorkPackage[] | Empty until the Supervisor submits a plan. |
| pendingDeliveries | Message[] | Messages queued while T3 was unreachable. |
| agents | Agent[] | Every agent launched in the run, including terminated ones (history). |
| reportPath? | path | Written by `finish_run`. |

**Status transitions**:
- `running` → `stopping` → `stopped`: user stop.
- `stopped` → `running`: the user runs `factory run` again (resume).
- `running` ↔ `paused_host`: T3 lost and back.
- `running` → `finished`: all packages merged.
- `running` → `ended_parked`: no package can move and at least one is parked.

## Task

Parsed from tasks.md lines of the form `- [ ] T012 [P] [US1] Description`.

| Field | Type | Notes |
|---|---|---|
| id | string | `T012` |
| done | bool | True if checked at start, or once its package is merged. |
| parallel | bool | The `[P]` marker. |
| story? | string | `US1`, etc. |
| phase | string | The enclosing `## Phase N: …` heading. |
| text | string | |
| packageId? | id | Set by the plan. |

## WorkPackage

| Field | Type | Notes |
|---|---|---|
| id | string | `WP01` … zero-padded, in plan order. |
| title | string | |
| brief | string | Goal, the included tasks, spec references and acceptance criteria. Written by the Supervisor. |
| amendments | {at, text, reason}[] | FR-014 |
| taskIds | string[] | Every open task belongs to exactly one package (FR-010). |
| dependsOn | id[] | Must reference existing packages. The graph must be acyclic. |
| groupingReason | string | |
| state | enum | `planned`, `in_progress`, `failed`, `merged`, `parked` |
| attempts | Attempt[] | |
| parkedWriteup? | string | |
| startedAt? / finishedAt? | time | |

**Derived values** (computed, not stored):
- `ready`: the state is `planned` or `failed`, and every package in `dependsOn` is `merged`.
- `phase`: taken from the current attempt (below).

**State transitions** (the core rejects every other transition):

```
planned ──start_attempt──▶ in_progress ──merge ok──▶ merged
                                │
                       attempt fails (limits / supervisor)
                                ▼
                             failed ──start_attempt (n < maxAttempts)──▶ in_progress
                                └──park_package / auto at n == maxAttempts──▶ parked
```

## Attempt

| Field | Type | Notes |
|---|---|---|
| n | int | Starts at 1. |
| mode | enum | `fresh` (new worktree from the latest base) or `continue` (reuses the previous attempt's worktree and branch). |
| worktreePath | path | `.factory/<run>/worktrees/<wp>-a<n>`, or the reused path. |
| branch | string | `factory/<run>/<wp>-a<n>`, or the reused branch. |
| baseShaAtStart | sha | |
| guidance? | string | The Supervisor's instructions for this attempt. |
| phase | enum | `implementing`, `reviewing`, `accepting`, `merging`, `done` |
| reviewCycles | int | Incremented on every review verdict. |
| acceptanceRejections | int | Incremented on every acceptance rejection. Merge conflicts do not count. |
| reviewedSha? / acceptedSha? | sha | See research R9. |
| openFindings | Finding[] | The latest findings from the Reviewer or Acceptor. |
| outcome | enum | `active`, `merged`, `failed`, `abandoned` |
| failureReason? | string | |
| agents | {implementor?, reviewer?, acceptor?}: id | The current agent for each role. Replaced agents are kept in history through Agent.replacedBy. |

**Phase transitions** (guarded by the role of the agent calling the tool):

| From | Tool (role) | Condition | To |
|---|---|---|---|
| implementing | `handoff_to_review` (Implementor) | | reviewing |
| reviewing | `review_verdict` approve (Reviewer) | no findings | accepting. Sets reviewedSha = HEAD. An approve that carries findings follows the `changes` rows below. |
| reviewing | `review_verdict` changes (Reviewer) | reviewCycles < max | implementing |
| reviewing | `review_verdict` changes (Reviewer) | reviewCycles == max, no major findings | accepting. Converted to an approval; the minor findings are recorded as residual (FR-024). |
| reviewing | `review_verdict` changes (Reviewer) | reviewCycles == max, a major finding remains | attempt failed |
| accepting | `acceptance_verdict` reject (Acceptor) | rejections < max | implementing |
| accepting | `acceptance_verdict` reject (Acceptor) | rejections == max | attempt failed |
| accepting | `sync_with_base` (Acceptor) | conflicts | implementing. reviewedSha and acceptedSha are cleared. |
| accepting | `complete_package` (Acceptor) | preconditions pass (below) | merging → done. The package becomes `merged`. |
| any | `fail_attempt` (Supervisor) | | attempt failed |

**Merge preconditions**, checked by the core inside the merge lock:
1. `acceptedSha == HEAD` of the attempt branch.
2. Base is an ancestor of HEAD (the branch is up to date).
3. `reviewedSha..HEAD` contains only conflict-free merge commits from base made by `sync_with_base` (research R9).
4. The user's checkout is on `baseBranch` and has no uncommitted changes outside `.factory/`.

If any of these fail, the tool is rejected with the reason. For check 4, the Supervisor and the user are also notified and merging pauses (FR-030).

## Finding

| Field | Type | Notes |
|---|---|---|
| severity | enum | `major` or `minor`. Acceptance findings are always `major`. |
| text | string | |
| location? | string | A file or line, or a step that reproduces it. |

## Agent

| Field | Type | Notes |
|---|---|---|
| id | id | The T3 thread id. |
| role | enum | `supervisor`, `implementor`, `reviewer`, `acceptor` |
| packageId? / attempt? | | Absent for the Supervisor. |
| title | string | `WP03 - Implementor`, `WP03 - Implementor (attempt 2)`, or `Supervisor` (FR-071). |
| model | string | `models[role] ?? defaultModel` (FR-090). |
| link | string | The T3 link to the thread. |
| state | enum | `starting`, `working`, `idle`, `stuck`, `crashed`, `terminated` |
| lastActivityAt / lastMessageAt | time | Updated by extension events and by the router. |
| startedAt / endedAt? | time | |
| endReason? | string | |
| replacedBy? | id | |

**States**:
- `starting` → `working` ↔ `idle` → `terminated`.
- `stuck` is set by the watchdog. It applies only to the agent that holds the current phase, idle or not, once the stuck threshold has passed.
- `crashed` is set when the poll finds the thread ended or errored without a `session_shutdown` reason.
- An agent that is `stuck` or `crashed` stays that way until the Supervisor calls `replace_agent` or `nudge_agent`.

**Invariant** (FR-020, FR-062): for each (package, attempt, role), at most one agent is not `terminated`. Across the run, at most one Supervisor agent is not `terminated`.

## Message

| Field | Type | Notes |
|---|---|---|
| id | id | |
| at | time | |
| from | {role, agentId} | `core` for status reports. |
| to | {role, agentId?} | |
| packageId? / attempt? | | |
| kind | enum | `brief`, `handoff`, `findings`, `verdict`, `conflict`, `guidance`, `nudge`, `status_report`, `event`, `note` |
| body | string | |
| delivery | enum | `delivered`, `spawned` (the recipient was launched to receive it), `queued_host`, `rejected` |
| rejectReason? | string | |

## BoardEntry

Appended to `boards/<wp>.md`. Fields: at, author role, attempt, kind (`handoff`, `findings`, `verdict`, `residual`, `acceptance`, `guidance`, `decision`, `conflict`, `note`), and a markdown body.

## SupervisorAction

| Field | Type | Notes |
|---|---|---|
| at | time | |
| action | string | The tool name, or a core-initiated action (`core.replace_supervisor`, `core.pause_merging`, …). |
| packageId? / agentId? | | |
| reason | string | Required for every Supervisor tool call (FR-059). |
| details? | object | |

## Config

| Field | Default | Spec |
|---|---|---|
| defaultModel | — (required) | FR-090 |
| models.{supervisor,implementor,reviewer,acceptor}? | — | FR-090 |
| maxParallelPackages | 3 | FR-013 |
| supervisorIntervalMinutes | 5 | FR-050 |
| stuckThresholdMinutes | 10 | FR-052 |
| maxReviewCycles | 3 | FR-024 |
| maxAcceptanceRejections | 3 | FR-026 |
| maxAttempts | 3 | FR-057 |
| dashboardPort | 8790 | FR-082 (always bound to 127.0.0.1) |
| t3.providerInstance | `factory-pi` | research R2 |
| t3.endpoint / t3.tokenFile | `http://127.0.0.1:3773/mcp` / `~/.config/factory/t3-token` | research R1 |
| promptsDir | `<repo>/.factory/prompts` (overrides) → built-in `prompts/` | FR-093 |

**Precedence**: CLI flags > `<repo>/.factory/config.json` > built-in defaults. Model strings are validated against `pi --list-models` at start (FR-002).
