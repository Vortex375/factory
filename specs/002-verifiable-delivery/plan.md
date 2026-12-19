# Implementation Plan: Verifiable Delivery

**Branch**: `002-verifiable-delivery` | **Date**: 2026-12-19 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/002-verifiable-delivery/spec.md`

## Summary

The factory stops trusting agents' claims of "done" and "verified":

- **Requirements ledger.** The core extracts the feature's requirements (FR, SC, acceptance scenarios, contract files) from the spec at run start. The Supervisor must assign every one to a package. Briefs quote them word for word. Reviewers and Acceptors must report each one as met (with evidence), not met, or not verifiable.
- **Honest task completion.** Only tasks reported done are ticked.
- **Decisions.** Product questions go to the Supervisor through a structured request/decide pair. The Supervisor may waive requirements or leave tasks open, and every decision is reported.
- **Incomplete runs.** A run that leaves anything open, waived or unverified ends `ended_incomplete` (exit 3), not `finished`.

The technical approach adds a spec parser and an append-only ledger to the run folder, extends four tools, adds two tools, and generates report sections from recorded facts. No new dependency is needed. See [research.md](./research.md).

## Technical Context

**Language/Version**: TypeScript on Node.js ≥ 22.19 through type stripping (erasable syntax only), as in 001.

**Primary Dependencies**: unchanged (`@modelcontextprotocol/sdk` at runtime; pi supplies the extension's types). No new dependency.

**Storage**: the run folder (001 [run-folder.md](../001-agent-software-factory/contracts/run-folder.md)):
- `state.json` gains `requirements`, `outOfScope`, `decisions`, `specHash`, and per-package `requirementIds`;
- a new append-only `ledger.jsonl`;
- `report.md` gains core-generated sections.

**Testing**: `node:test` + `node:assert` against `FakeHost` and temporary git repos; the fixtures `sample-001` and `sample-002-impossible` (the word-count feature). One live smoke run (quickstart §2–§3).

**Target Platform**: Linux, single machine, as in 001.

**Project Type**: CLI with a long-running local core, a pi extension and a local dashboard, as in 001.

**Performance Goals**:
- spec parsing in under 100 ms for specs of ~200 requirements;
- a decision request visible on the dashboard within 5 s (existing SSE path).

**Constraints**:
- rules enforced in code (Principle I);
- backward-compatible resume of runs started before this change;
- no change to how agents use git.

**Scale/Scope**: features with up to ~200 requirements and ~100 tasks; about +600 lines of core code plus tests.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*

| Principle | Check | Result |
|---|---|---|
| I. Deterministic policy | These rules are code, not prompts: plan coverage of requirements, completeness of requirement and task reports, refusal of `not_met`, ticking only done tasks, waivers only by Supervisor decision, and the end status. | Pass |
| II. Observable | The ledger, decisions and report sections are files in the run folder. Requests and decisions are logged and posted to boards. The dashboard shows requirements, decisions and open tasks. | Pass |
| III. Off-the-shelf first | No new dependency. The parser follows `tasks.ts`, and decisions reuse the router, boards and wake-ups. | Pass |
| IV. Never lose work | Merges are unchanged except that fewer tasks get ticked. Open tasks stay in tasks.md for later runs. Resume reads older state files. | Pass |
| V. Testable without LLMs | All new logic is pure or handler-level: parser, validation, status derivation, end status. It is tested against FakeHost. | Pass |

**Post-design re-check (after Phase 1)**: still passes. The contracts add no network exposure and no new process, and every new rule has a named test in [quickstart.md](./quickstart.md) §1.

## Project Structure

### Documentation (this feature)

```text
specs/002-verifiable-delivery/
├── plan.md              # This file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/           # Phase 1: deltas to 001's contracts
│   ├── factory-tools.md
│   ├── run-folder.md
│   ├── cli.md
│   └── dashboard.md
└── tasks.md             # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── cli.ts                # exit code 3, queue severity, status lines, empty-ledger warning
├── core/
│   ├── types.ts          # Requirement, LedgerEntry, Decision; Run/WorkPackage/Task fields; RunStatus ended_incomplete
│   ├── spec.ts           # NEW: requirement extraction from spec.md + contracts/
│   ├── ledger.ts         # NEW: report validation, ledger append/read, derived statuses, end status
│   ├── store.ts          # runPaths.ledger
│   ├── run.ts            # extract at start (duplicate → error, empty → warning), specHash, runEach severity
│   ├── machine.ts        # reviewVerdict: not_met → major findings
│   ├── git.ts            # mergeIntoBase ticks only given ids (unchanged signature, fewer ids)
│   ├── schemas.ts        # new params; request_decision, decide
│   ├── watchdog.ts       # status report: openDecisions
│   ├── dashboard.ts      # snapshot additions
│   ├── report.ts         # NEW: generated report sections
│   └── tools/
│       ├── common.ts     # request_decision (all roles)
│       ├── reviewer.ts   # requirements report
│       ├── acceptor.ts   # requirements + task report, done-only ticking
│       └── supervisor.ts # plan_packages assignment, decide, briefFor sections, verify_package, finish_run
├── extension/index.ts    # no change expected (tool list comes from schemas)
└── dashboard/index.html  # Requirements, Decisions, Not verified, Open tasks
prompts/                  # supervisor, implementor, reviewer, acceptor: new tool usage only
tests/
├── unit/                 # spec.test.ts, ledger.test.ts, report.test.ts + additions to tools/machine/run-each tests
└── integration/          # verifiable-delivery.test.ts: plan → report → decide → incomplete end
```

**Structure Decision**: the single-package layout from 001. There are three new core modules, each a single concern used by more than one caller:
- `spec.ts`, used at run start and by tests;
- `ledger.ts`, used by the reviewer and acceptor handlers, `finish_run`, the dashboard and the report;
- `report.ts`, used by `finish_run`.

Everything else extends existing files.

## Complexity Tracking

No constitution violations to justify.
