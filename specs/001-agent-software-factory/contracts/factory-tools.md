# Contract: Factory Tools (agent-facing)

These are pi tools registered by the factory extension. After binding, each session sees only its role's tools (`pi.setActiveTools`). The core re-checks the caller's role and the pipeline state on **every** call and rejects violations (FR-042, FR-062).

**Result shape**: `{ ok: true, ... }` or `{ ok: false, error, allowedNext: string[] }`. A rejected call never changes state.

**Logging**: every successful call is written to `messages.jsonl`. Supervisor calls are also written to `actions.jsonl`. Calls marked **[board]** also append an entry to the package's message board.

## All package roles (Implementor, Reviewer, Acceptor)

| Tool | Params | Effect |
|---|---|---|
| `board_read` | — | Returns the package's board (markdown) and brief, with amendments. |
| `board_post` | `kind: note\|decision`, `text` | **[board]** |
| `package_status` | — | Phase, cycle counts, the current agent for each role, and open findings. |

## Implementor

| Tool | Params | Preconditions → Effect |
|---|---|---|
| `handoff_to_review` | `summary` (what changed, how it was tested) | **Precondition:** phase `implementing`, and the worktree is clean (all work committed). **Effect:** **[board]** handoff; phase becomes `reviewing`. The Reviewer is sent the summary and is spawned if absent. |

## Reviewer

| Tool | Params | Preconditions → Effect |
|---|---|---|
| `review_verdict` | `verdict: approve\|changes`, `summary`, `findings: {severity: major\|minor, text, location?}[]` (required when `verdict` is `changes`) | **Precondition:** phase `reviewing`. **Effect:** **[board]** verdict and findings, then follows the transitions in data-model § Attempt. **On approve** (no findings): the Acceptor is sent the review summary and is spawned if absent. **On changes**, or an approve that carries findings: below the cycle limit the Implementor is sent all findings, minor ones too. **On failure:** the Supervisor is woken (FR-051). |

## Acceptor

| Tool | Params | Preconditions → Effect |
|---|---|---|
| `acceptance_verdict` | `verdict: reject`, `summary`, `findings: {text, steps?}[]` | **Precondition:** phase `accepting`. **Effect:** **[board]**; phase becomes `implementing` and the Implementor is sent the findings, or the attempt fails when the rejection limit is reached. |
| `sync_with_base` | — | **Precondition:** phase `accepting`. **Effect:** the core merges the latest base branch into the attempt branch. Returns `{ upToDate }`, `{ merged: sha }`, or `{ conflicts: path[] }`. **On conflicts:** the merge is aborted, **[board]** `conflict`, both approvals are cleared, the phase becomes `implementing`, and the Implementor is sent the conflicting paths. |
| `complete_package` | `summary`, `evidence` (what was exercised: commands, browser or emulator steps, observed results), `uiTesting: performed\|not_applicable`, `notApplicableReason?` | **Precondition:** phase `accepting`. **Effect:** records `acceptedSha = HEAD`, then checks the merge preconditions (data-model) inside the merge lock. **On success:** merges with `--no-ff` into the base branch in the user's checkout and checks the package's tasks off in tasks.md in the same commit (`factory: merge WPxx (T010–T014)`), **[board]** acceptance. The package becomes `merged`, the Supervisor is woken, and the call returns `{ mergeSha }`. **On failure:** returns the failed precondition. |

## Supervisor

Every Supervisor tool takes a required `reason` string, which is logged (FR-059).

| Tool | Params | Preconditions → Effect |
|---|---|---|
| `status_report` | — | The same report the timer delivers, on demand (FR-050). |
| `list_agents` | `includeTerminated?` | |
| `read_transcript` | `agentId`, `view: messages\|activity`, `cursor?` | Proxies `t3_thread_read`. |
| `inspect_package` | `packageId` | Brief, attempts, board, `git log`/`diff --stat` of the attempt branch against base, and the worktree status. |
| `plan_packages` | `packages: {id, title, brief, taskIds, dependsOn, groupingReason}[]` | **Precondition:** at run start, or re-planning only packages in state `planned`. **Validation:** every open task appears exactly once, the dependency ids exist, and the graph is acyclic. **Effect:** packages are created. |
| `start_attempt` | `packageId`, `mode: fresh\|continue`, `guidance?` | **Preconditions:** the package is ready, `in_progress` packages < maxParallel, and attempts < maxAttempts. `continue` requires a previous attempt. **Effect:** creates the worktree (fresh), seeds the board, and launches a **new** Implementor with the brief, amendments and guidance. It never reuses agents from earlier attempts (FR-056). |
| `replace_agent` | `agentId`, `guidance` | Terminates the agent and launches a fresh agent of the same role on the same attempt. The new agent receives the board, the brief and the guidance (FR-054). |
| `nudge_agent` | `agentId`, `message` | Queues a message to the agent, e.g. "continue, you have not handed off". |
| `amend_brief` | `packageId`, `text` | **[board]** guidance (FR-014). |
| `fail_attempt` | `packageId` | Fails the current attempt and terminates its agents. |
| `park_package` | `packageId`, `writeup` | **Precondition:** state `failed`. The core parks automatically when attempts == maxAttempts. |
| `verify_package` | `packageId` | Checks the record deterministically: implementor handoff, review approval, acceptance approval with evidence, the merge commit is on base, and the tasks are checked off. Returns pass, or the list of gaps (FR-055). |
| `cleanup_package` | `packageId` | Terminates and archives the package's threads and removes the worktree. Deletes the branch if the package is merged; keeps it otherwise (FR-058). |
| `log_decision` | `text`, `packageId?` | For example, why capacity was left unused (US3-4). |
| `finish_run` | `report` (markdown) | **Precondition:** every package is merged, or no package can move. **Effect:** cleans up whatever is left, writes `report.md`, and sets the run to `finished` or `ended_parked` (FR-061). |

## Blocked inside factory sessions (extension `tool_call` hook)

- **Supervisor:** `write`, `edit` and `bash`. It has read-only investigation tools plus the factory tools (FR-021).
- **All roles:** T3 tools that create top-level threads or message threads other than their own children (`t3_thread_launch`, `t3_thread_send` to non-children, `t3_thread_transfer`, `t3_thread_handoff`, `t3_worktree_handoff`). Sub-agents through pi-subagents or T3 child delegation remain allowed (FR-031).
