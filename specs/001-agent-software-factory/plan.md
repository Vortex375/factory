# Implementation Plan: Agent Software Factory

**Branch**: `001-agent-software-factory` | **Date**: 2026-12-17 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-agent-software-factory/spec.md`

## Summary

The factory turns a speckit feature directory into merged, reviewed and accepted code. It runs a Supervisor agent plus an Implementor → Reviewer → Acceptor trio per work package.

The pieces:
- **One small core process per run, written in TypeScript on Node.** It owns all policy:
  - state machine;
  - limits;
  - routing;
  - stuck and crash detection;
  - the 5-minute Supervisor timer;
  - the merge lock and merge preconditions;
  - logs, boards, dashboard.
- **T3 Code hosts every agent as a pi thread.** The core drives T3 through its MCP endpoint: launch idle, queue messages, read status and transcript, interrupt, archive, rename. That gives live visibility in T3 with titles like `WP03 - Implementor`.
- **A factory pi extension** is loaded through a dedicated T3 provider instance. It binds each session to its role through `T3CODE_THREAD_ID`, injects the role prompt, exposes only that role's factory tools, and reports activity events to the core over a Unix socket.

Research is in [research.md](./research.md): §§1–6 are the architecture research, §7 the Phase 0 resolutions.

## Technical Context

**Language/Version**: TypeScript, run directly on Node.js ≥ 22.19 through built-in type stripping (erasable syntax only). Node 26 is installed.

**Primary Dependencies**:
- runtime: `@modelcontextprotocol/sdk` (T3 MCP client);
- the extension uses pi's own `@earendil-works/pi-coding-agent` types and `typebox`, both supplied by pi at runtime;
- dev only: `typescript`, `@types/node`.

**External systems**: pi ≥ 1.8 (harness), T3 Code ≥ 0.1.16 (session host, MCP), git ≥ 2.40 (worktrees, merges).

**Storage**: files in `<repo>/.factory/<run-id>/`, with the core as the single writer:
- `state.json`, written atomically;
- `actions.jsonl` and `messages.jsonl`, append-only;
- `boards/*.md`.

([contracts/run-folder.md](./contracts/run-folder.md))

**Testing**:
- `node:test` + `node:assert`:
  - unit and integration tests against `FakeHost` and temporary git repos;
  - opt-in platform tests against live T3/pi.
- One end-to-end smoke run per release ([quickstart.md](./quickstart.md)).

**Target Platform**: Linux, on a single machine running T3 Code and the factory. macOS should work but isn't a goal.

**Project Type**: CLI and a long-running local service with a pi extension and a local web dashboard.

**Performance Goals** (from the spec's success criteria):
- crash detected within ≤ 30 s (poll) and replaced within ≤ 2 min;
- stuck agent replaced within ≤ interval + threshold;
- dashboard updates within ≤ 5 s (server-sent events, 250 ms debounce);
- tool round-trip from extension to core within ≤ 200 ms locally.

**Constraints**:
- The dashboard and API are local only (127.0.0.1 / Unix socket).
- Agents run unattended in full access.
- The core must never touch uncommitted changes in the user's checkout.
- The core survives T3 restarts by pausing.

**Scale/Scope**:
- up to about 10 parallel packages (≈ 31 live threads);
- features with about 100 tasks;
- runs lasting many hours;
- one repository and one feature per run.

The core is estimated at 2k lines plus tests.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Gate | Pre-research | Post-design |
|---|---|---|---|
| I. Deterministic policy, agent judgement | Routing, pipeline order, the one-per-role rule, limits and merge preconditions are enforced in core code; agents judge only. | ✅ This is the architecture: code detects, the agent decides (D4). | ✅ `machine.ts` transition tables ([data-model](./data-model.md)). Every factory tool is re-validated in the core and returns `allowedNext` ([factory-tools](./contracts/factory-tools.md)). Review and attempt limits and the minor/major rule at the cycle limit are computed by the core. |
| II. Observable by default | Every agent is live in T3 with a conventional name; every message and action is logged with a reason; state is readable from disk. | ✅ T3 hosts every session (D1). | ✅ Threads are launched by the core in T3 with titles and the drift check (R6). `messages.jsonl` and `actions.jsonl` are written, and `reason` is required on every Supervisor tool. `factory status` reads files only. Sub-agents use T3 child delegation, so they show as child threads under their parent (see note 1). |
| III. Off-the-shelf first | Reuse pi, T3, git and speckit; custom code only in the core, extension, prompts, dashboard and CLI; justify dependencies. | ✅ | ✅ One runtime dependency (MCP SDK), justified below. `SessionHost` has two real implementations (T3Host, FakeHost). No framework, bundler or database. |
| IV. Never lose work | Never touch uncommitted user changes; merge only with review + acceptance approvals for the merged state; serial merges after sync; durable, resumable state; keep failed branches. | ✅ | ✅ Merge preconditions 1–4 run inside the lock, with a clean-checkout check that pauses merging. Approvals are tied to shas (R9, note 2). `state.json` is written atomically, with resume and re-adoption. Cleanup keeps unmerged branches, logs and boards. |
| V. Testable without LLMs | The core's logic is tested against a fake host with `node:test`; one smoke run per release; every bug fix adds a test. | ✅ | ✅ `FakeHost`, a fake clock and temporary git repos cover every transition, limit, detector, precondition and resume. Smoke and drills are in [quickstart](./quickstart.md). |
| Tech constraints | TS on Node ≥ 22.19, single-writer files, local-only dashboard, no sessions T3 can't see. | ✅ | ✅ (note 1) |

**Notes**:
1. **Sub-agents.** pi-subagents children aren't T3 threads; T3 shows only read-only progress for them. To meet Constitution II, role prompts direct delegation to **T3 child threads**, which are visible with lineage under their parent. The factory doesn't install pi-subagents. This refines research §2: pi-subagents remains possible but isn't the recommended path.
2. **R9 reading of "approval for the exact state".** Acceptance must be for exactly HEAD. Review approval stays valid across conflict-free merges from base that the core makes, because they don't change the package's own change set. Any other commit, or any conflict resolution, voids both approvals. A PATCH amendment to the constitution (v1.0.1) is suggested to state this explicitly. It doesn't block the gate.

**Gate result: PASS** (pre-research and post-design).

## Project Structure

### Documentation (this feature)

```text
specs/001-agent-software-factory/
├── spec.md
├── plan.md              # this file
├── research.md          # architecture research + Phase 0 resolutions (§7)
├── data-model.md        # entities, transitions, merge preconditions
├── quickstart.md        # validation scenarios
├── contracts/
│   ├── factory-tools.md # agent-facing tools per role
│   ├── core-api.md      # extension ↔ core (Unix socket)
│   ├── session-host.md  # core → T3 (MCP) and FakeHost
│   ├── cli.md           # factory doctor | run | status | stop
│   ├── dashboard.md     # 127.0.0.1 page + server-sent events
│   └── run-folder.md    # .factory/ layout and formats
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks (not created here)
```

### Source Code (repository root)

```text
package.json              # bin "factory"; scripts: test, typecheck
tsconfig.json             # strict, noEmit, erasableSyntaxOnly
src/
├── cli.ts                # doctor | run | status | stop
├── core/
│   ├── types.ts          # data-model types
│   ├── store.ts          # run folder: atomic state.json, JSONL logs, boards
│   ├── config.ts         # defaults ← .factory/config.json ← flags; model validation
│   ├── tasks.ts          # tasks.md parser and check-off
│   ├── machine.ts        # pure transition/guard tables: package, attempt, agent (Principle I)
│   ├── schemas.ts        # JSON Schemas of all factory tools (shared with the extension)
│   ├── titles.ts         # session title convention
│   ├── scheduler.ts      # readiness and capacity
│   ├── router.ts         # message routing, on-demand spawn, message log
│   ├── tools/            # factory tool handlers, validate → apply → route → log
│   │   ├── index.ts      #   dispatch by name + role check
│   │   ├── common.ts     #   board_read, board_post, package_status
│   │   ├── implementor.ts
│   │   ├── reviewer.ts
│   │   ├── acceptor.ts
│   │   └── supervisor.ts
│   ├── git.ts            # worktrees, sync_with_base, merge lock and preconditions
│   ├── watchdog.ts       # status poll, stuck and crash detection, status report builder
│   ├── supervisor.ts     # timer, event wake-ups, Supervisor launch and replacement
│   ├── host.ts           # SessionHost interface + T3Host (MCP client)
│   ├── api.ts            # Unix-socket HTTP API for the extension
│   ├── dashboard.ts      # 127.0.0.1 HTTP + server-sent events
│   └── run.ts            # composition root: start / resume / stop
├── extension/
│   └── index.ts          # pi extension: binding, role prompt, tool set, activity events, tool_call guard
└── dashboard/
    └── index.html        # vanilla JS, consumes /api/events
prompts/
├── supervisor.md
├── implementor.md
├── reviewer.md
└── acceptor.md
scripts/
└── make-sample-repo.sh   # throwaway repo + sample speckit features for smoke and drills
tests/
├── unit/                 # machine, tasks, config, watchdog, tools (FakeHost)
├── integration/          # full pipeline on FakeHost + temp git repo; merge safety; resume
├── platform/             # opt-in live T3/pi checks (quickstart §0)
└── fixtures/             # sample speckit features (incl. an impossible one for drills)
```

**Structure Decision**: one package at the repository root. The core, extension and dashboard ship together and share `src/core/types.ts`. The extension is loaded by pi directly from `src/extension/index.ts` (no build). The FakeHost lives in `tests/` and implements the `SessionHost` interface from `host.ts`.

## Complexity Tracking

| Item | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Runtime dependency `@modelcontextprotocol/sdk` | T3's MCP endpoint is the only complete control surface (launch, existing worktree, interrupt, force stop, rename, archive, group). | **A hand-rolled JSON-RPC client:** the streamable-HTTP handshake, session ids, server-sent-event responses and error mapping would have to be maintained by us. **The `t3` CLI:** lacks half the operations. |
| Dev dependencies `typescript`, `@types/node` | Type-checking only (`tsc --noEmit`). Nothing ships. | **No type-checking:** the shared types between core and extension would drift silently. |
| Binding records outside the run folder (`$XDG_STATE_HOME/factory/threads/`) | A T3-launched pi process only knows its thread id. It needs a fixed lookup location to find the core's socket. | **Static env in the provider instance:** can't name a per-run socket. **Parsing a first-message header:** text parsing, which violates Principle I. These records are derived pointers, not state. |
