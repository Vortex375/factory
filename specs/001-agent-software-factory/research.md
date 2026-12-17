# Research & Architecture Decisions: Agent Software Factory

**Date**: 2026-12-17 · **Spec**: [spec.md](./spec.md)

This records the research behind the spec, the decisions taken in the architect interview, the split between off-the-shelf and custom parts, and the recommended tech stack. `/speckit-plan` should build on it and close the open items in [§6](#6-open-items-to-close-in-speckit-plan-spikes).

## 1. Lessons from the prototype (`seraph/factory`, removed in seraph `c43230c`)

The prototype was about 2.2k lines of Node.js with no dependencies. It used:

- a deterministic supervisor;
- an LLM "coordinator";
- five roles: planner, implementor, reviewer, acceptance, coordinator;
- `pi --mode rpc` child processes;
- a file outbox/inbox bus with envelope validation;
- worktrees per work package;
- a 15 s watchdog;
- a read-only web UI.

It delivered about 80 work packages on a real project.

**Keep:**

- Deterministic code enforces policy: routing, limits, merge preconditions. The LLM decides only judgement calls.
- Sticky sessions: fix rounds return to the same Implementor and Reviewer.
- A fresh generation of agents after escalation.
- Update-before-merge into the base branch.
- Role prompts editable without code changes.
- Default limit of 3 review rounds.

**Change:**

- **The prototype's agents were invisible to T3 Code, because it owned the pi processes.** The new factory has T3 host the sessions.
- Handoffs were "final-reply JSON envelopes" parsed from assistant text, which was brittle and needed resend loops. The new design uses explicit factory tools: a handoff is a tool call that the factory validates on the spot.
- No dependency graph. The new design adds dependencies between work packages.
- The separate Planner role is dropped. The Supervisor forms work packages, which you confirmed.
- A merge gap. The log shows "close WP-036 acceptance-merge gap". The new design makes the Supervisor verify the merge record for every package (FR-055).

## 2. Off-the-shelf research

### pi (harness, v1.8.0 installed)

- **Ways to run it:** interactive TUI, `-p` print, `--mode json`, `--mode rpc` (JSONL over stdin/stdout), and an in-process SDK (`createAgentSession`).
- **Injecting messages:** only through the RPC stdin of the process that owns the session (`prompt` / `steer` / `follow_up`), or from inside the session by an extension (`pi.sendMessage(..., {deliverAs, triggerTurn})`, `pi.sendUserMessage`). Nothing outside can attach to a running session.
- **Sessions:** JSONL under `~/.pi/agent/sessions/--<cwd>--/`. Named via `--name` or `pi.setSessionName`. Resumed via `--session <id|path>`.
- **Extensions:** TypeScript, loaded with `-e` or from packages. They provide `registerTool`, `pi.on(event)` hooks (`session_start`, `agent_settled`, `tool_call` with block, ...), `ctx.shutdown()`, and `ctx.isIdle()`.
- **No built-in sub-agents or agent-to-agent messaging.**
- **Liveness signals:** `agent_settled` means really idle. The `tool_execution_*` and `message_*` events count as activity. `auto_retry_*` events show provider trouble.

### T3 Code (v0.1.16 installed)

- **Native pi provider:** T3 runs `pi --mode rpc --session <path>` and owns the process. Provider instances accept `launchArgs` and `environment`, so extensions and prompts can be loaded per instance.
- **T3 cannot live-show pi sessions it didn't launch.** Its "thread import" is a one-time transcript copy. ⇒ For live watching in T3, **T3 must host every agent session.**
- **CLI:**
  - `t3 thread start <project> <msg> --provider --model --title --worktree <base> --branch <name> [--wait --json --output-schema]`
  - `t3 thread send` (a busy thread gets the message as its next turn; nothing is interrupted)
  - `t3 thread show --json`
  - `t3 thread list`
  - `t3 thread configure` (new in 0.1.16: switch provider/model)
  - `t3 project add`
  - `t3 serve` (headless)
- **MCP endpoint** (`/mcp`, pairing or OAuth, Read-only / Supervised / Full scopes):
  - `t3_thread_launch|wait|read|list|configure`;
  - per the docs, outside agents can "launch, message, and stop threads";
  - MCP events (poll/stream/webhook) for turns.
- **Permissions:** new threads default to Full access. Pi supports Supervised, Auto-accept-edits and Full access ("Auto" behaves as Supervised). `t3 thread start` has no runtime-mode flag, so this relies on the project or global default.
- **Workflows** (0.1.16, Labs): durable TypeScript workflows with `agent` steps, `sleep`, `every()` triggers, `wait`/`signal`, and concurrency pools. Assessed in §3, decision D9.
- **Also present:** a headless browser (`t3 browser`), which may serve the Acceptor's UI testing, and subagent lineage display.

### Messaging options assessed

| Option | Verdict | Why |
|---|---|---|
| **agent-intercom-pi** (dataforxyz) | Rejected | Pushes 1:1 messages with wake-up and has durable inboxes. But it is same-machine only, has no broadcast, no supervisor-wide audit view and no spawning (needs the separate Linux+systemd orchestrator). It is AGPL-3.0, v0.10, 3 stars, and its core dependency is pinned to a git commit. With T3 hosting, it would be a second transport alongside T3's own send. |
| pi-intercom (nicobailon, MIT, upstream) | Not needed | Same model, better maintained. Worth considering later for direct peer chatter. |
| pi-messenger (Crew mode) | Reference only | File-based DM/broadcast, and its plan → work → review loop is worth reading. Its workers are `pi --mode json` subprocesses, which T3 can't see. |
| pi-subagents | **Use as-is (optional)** | Parent → child sub-agents with steer/resume/wait. This matches FR-031. Children report only to their parent. |
| MCP Agent Mail | Rejected | Polling only, with no way to wake an idle agent. |
| A2A packages, ACP | Rejected | Built for cross-machine or editor↔agent. Overkill or the wrong shape. |
| tmux send-keys, Gas Town `gt nudge` | Rejected | Doesn't work with T3-hosted RPC sessions. Fragile. |
| **Factory tools → factory core → `t3 thread send/start`** | **Chosen** | One path. Every message is validated and logged. The recipient is spawned on demand. T3 queues messages for a busy agent and wakes an idle one. |

### Prior art worth reading (not reused)

- **Gas Town** (steveyegge/gastown, ~19k ★, has a pi preset). Uses tmux. Its roles map well: Mayor ≈ Supervisor, Witness ≈ watchdog, Refinery ≈ merge queue. Good reference for stall detection and merge serialisation.
- **Pi Town** (pitown): a small, pi-native Gas Town clone.

## 3. Decisions (architect interview, 2026-12-17)

| # | Decision | Rationale / rejected alternatives |
|---|---|---|
| D1 | **T3 Code hosts all agent sessions.** The factory creates and messages them through T3. | It's the only way to get live T3 visibility. Rejected: the factory owning pi RPC processes, which makes agents invisible in T3. |
| D2 | **Sequential**: Implementor → Reviewer → Acceptor. Work fixed after acceptance feedback is reviewed again. | Simpler. The Acceptor never tests code that review is about to change. |
| D3 | **Work package** = group of tasks.md items, formed by the Supervisor (usually one phase or user story, respecting `[P]` and order). | Speckit tasks are too small for one agent trio each. The Acceptor needs an outcome it can test. |
| D4 | **Code detects, agent decides.** The core keeps state, runs the timer, detects stuck/crashed agents and ready work, and enforces limits. The Supervisor agent judges and acts through tools. | Matches your Supervisor-as-agent intent while keeping policy deterministic. That's the prototype's main lesson. |
| D5 | **Messaging through factory tools over T3.** No pi-intercom. | §2 table. |
| D6 | **Merge conflicts go back to the Implementor.** Merges are serialised, with update-before-merge. | Code changed after a conflict is reviewed again. |
| D7 | **Park after N attempts** (default 3) as "needs human". Independent work continues. | Bounds token burn without stopping the run. |
| D8 | **Message boards in the run folder** (`.factory/…`, git-ignored), as markdown. | They stay out of repository history, survive worktree removal, and the dashboard can show them. |
| D9 | **Own small core**, not T3 workflows. | T3 workflows are Labs (off by default) and replay-based. Changing a running workflow needs version bumps. Agent steps run in hidden threads. Handoffs would become workflow signals instead of agents messaging each other. Revisit if workflows mature. |
| D10 | **Model per role** with a factory default (your mid-interview requirement). | It maps to T3 `--provider/--model` per thread, and to `thread configure`. |
| D11 | **TypeScript on Node** for everything custom. | pi extensions must be TypeScript. One language means shared types. Node 26 is installed. |

## 4. Off-the-shelf vs. custom

| Concern | Provided by | Custom work |
|---|---|---|
| Agent runtime, dev tools, skills | **pi** + workspace skills | none |
| Session hosting, live viewing, naming, message queueing and wake-up, transcripts | **T3 Code** (threads) | thin client (CLI or MCP) |
| Worktree per package | **git** (`worktree`, `merge`), possibly via T3 `--worktree` | create/cleanup policy |
| Sub-agents | **pi-subagents** (optional, workspace-installed) | none |
| Task source | **speckit** tasks.md | parser for T-items, phases, `[P]`, checkboxes |
| UI testing for the Acceptor | browser tooling from workspace or T3 (`t3 browser`), emulators | none (role prompt guidance only) |
| **Factory core** (single process per run) | — | run state, package and attempt state machine, scheduler and timer, stuck and crash detection, message routing and validation, hard limits, merge lock, Supervisor wake-ups with status reports, action and message logs, resume after restart |
| **Factory pi extension** | — | role-scoped tools (handoff, findings, verdict, board post, complete/merge for the Acceptor; supervision tools for the Supervisor) that call the core; binds the session to its role and package; reports activity |
| **Role instructions** | — | four editable prompt files |
| **Dashboard** | — | one static page with live updates |
| **CLI** | — | `run`, `status`, `stop` (resume = `run` again) |

## 5. Recommended tech stack (for the plan)

- **Language/runtime:** TypeScript on Node ≥ 22.19 (26 installed). Use Node's type-stripping, or pi's jiti for the extension, so there's no build step where possible.
- **Dependencies:** as few as possible.
  - `typebox`: tool schemas, already a pi peer dependency.
  - `@modelcontextprotocol/sdk`: only if the T3 MCP endpoint is chosen over the CLI.
- **Core service:** one long-lived process per run. It is the **single writer** of state:
  - `state.json`, written atomically;
  - append-only JSONL for the action log and message audit log;
  - markdown message boards.

  No database needed. `node:sqlite` is a built-in fallback if querying gets heavy.
- **Extension ↔ core:** local HTTP over a Unix socket, or 127.0.0.1, in the run folder. Address and run id passed via the T3 provider-instance `environment`, or discovered from the session's cwd.
- **Dashboard:** `node:http`, one static HTML page with vanilla JS, server-sent events for live updates. Bound to 127.0.0.1.
- **Tests:** `node:test`, plus a fake session host to run the core's state machine without LLMs, plus one end-to-end smoke run on a throwaway repo with a cheap model.

## 6. Open items to close in `/speckit-plan` (spikes)

1. **Thread stop/interrupt/archive.** The CLI lacks them. Confirm the T3 MCP tool names, or fall back to ending the pi session from inside via the extension (`ctx.shutdown()` on a core command).
2. **Binding a T3-launched pi session to role and package.**
   - Candidates: per-role T3 provider instances (`launchArgs: -e <factory-ext> --append-system-prompt <role.md>`, `environment: FACTORY_ROLE`, socket path), with the package identified by worktree cwd or by a first-message header the extension intercepts.
   - Also confirm that the per-role model still works through `--model` with a per-role instance.
3. **Worktrees.** Decide whether T3's `--worktree/--branch` creates the package worktree, or the factory creates it and points threads at it. Reviewer and Acceptor must open threads in the *same* worktree, and the T3 project/path rules for that need checking.
4. **Unattended permissions.** Make sure factory threads always run in Full access: project default, or per instance.
5. **Liveness.** Choose between the extension reporting pi events (`agent_settled`, `tool_execution_*`) to the core, or polling `t3 thread show --json` or MCP events. Extension push is preferred.
6. **Title convention.** `--title` covers creation. Check that T3's auto-title regeneration doesn't overwrite the title.
7. **Headless operation.** `t3 serve` or `t3 service` for long unattended runs, and pausing when T3 is unreachable.
