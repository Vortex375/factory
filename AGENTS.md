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
