# Repository conventions

- TypeScript run directly by Node >= 22.19 (type stripping). Erasable syntax only: no `enum`, `namespace`, parameter properties or decorators.
- `import type` for type-only imports; relative imports include the `.ts` extension.
- Node built-ins first. New runtime dependencies need justification in plan.md (Complexity Tracking).
- Minimal, boring code. No abstraction without a second real implementation.
- Tests: `node:test` + `node:assert` only. No LLM or T3 needed for unit/integration tests.

## Commands

- `npm test` (runs `node --test tests/unit tests/integration`)
- `npm run typecheck`

## Constitution checklist (.specify/memory/constitution.md)

- [ ] I. Rules (routing, pipeline order, one agent per role, limits, merge preconditions) are enforced in code; agents only judge. Tools reject rule breaks and return `allowedNext`.
- [ ] II. Every agent is watchable in T3 (`WPxx - Role` / `Supervisor`); every message and action is logged with a reason; state is readable from files.
- [ ] III. Reuse pi, T3, git, speckit first; prefer Node built-ins; no speculative abstractions.
- [ ] IV. Never discard user's uncommitted changes; merge only reviewed+accepted exact SHAs, one at a time, after syncing from base; state written atomically; keep parked/abandoned work.
- [ ] V. Core logic covered by LLM-free `node:test` tests against a fake host; bug fixes add the smallest failing test.

## Architecture

```
factory run ──> core (single writer, rules in code)
                 ├─ T3 MCP ──> pi threads: Supervisor, WPxx Implementor/Reviewer/Acceptor, Feature - Reviewer
                 │               └─ factory pi extension (role prompt, role tools) ──unix socket──> core
                 ├─ git worktree per attempt (worktrees/<WPxx>-a<n>), merge only reviewed+accepted exact SHAs, one at a time
                 └─ .factory/<run-id>/ state + logs ──> factory status, dashboard
pipeline per package: implement -> review (<= maxReviewCycles) -> accept (<= maxAcceptanceRejections) -> merge
```

- Role tools reject rule breaks and return `allowedNext`.
- The core is the only writer of `.factory/`. `state.json` is written atomically; `ledger.jsonl` is append-only. `core.pid` exists while the core runs; the socket lives in `$XDG_RUNTIME_DIR` (or tmp) as `factory-<hash>.sock`.
- Requirements: ids are extracted from `spec.md` (FR-, SC-, scenario ids) and `contracts/`; duplicates fail preflight (exit 1), no ids only warns. Packages report each assigned id in `ledger.jsonl` as `met` (evidence), `not_met` or `not_verifiable` (reason); status is derived from the latest entries.
- Decisions: agents call `request_decision`; the Supervisor answers with `decide` (choose an option, waive named requirements, or leave tasks open). Waived/open items surface in `report.md` and make the run `ended_incomplete` (exit 3).
- Verification plan is recorded at planning; unverifiable requirements are verification gaps and each needs a decision.
- At Reviewer handoff, changed files no task names are marked unplanned; approval needs each one justified (`unplannedFiles`) or named in a finding.
- Feature review starts after the last package merges (prompt `prompts/feature-review.md`). Findings become task-less fix packages or Supervisor decisions, up to `maxFeatureReviewRounds`; an unresolved major at the limit → `ended_incomplete`.
- Resume re-adopts live threads, marks the rest terminated and wakes the Supervisor with a reconciliation report. SIGTERM/Ctrl-C/`factory stop` archive threads, persist state, exit 0.
- `npm run test:platform` (opt-in, `FACTORY_PLATFORM_TESTS=1`) runs against live T3 + pi and costs cheap-model tokens.
