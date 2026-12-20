# factory

Runs a speckit feature (`spec.md` + `tasks.md`) through a pipeline of pi agents hosted in T3 Code: Supervisor, Implementor, Reviewer, Acceptor. The core process enforces routing, order, limits and merge preconditions in code. The agents only judge.

## Prerequisites

- Node >= 22.19, git >= 2.40
- `pi` >= 1.8 with at least one model configured (`pi --list-models`)
- T3 Code >= 0.1.16 running (desktop app, `t3 serve` or `t3 service`)
- The target project is a git repository on its base branch with no uncommitted changes outside `.factory/`

## Setup

Follow **[docs/first-start.md](docs/first-start.md)**. In short:

```bash
npm install && npm link
# T3 → Settings → Providers: add Pi instance `factory-pi`, Launch arguments `-e <this checkout>/src/extension/index.ts`
factory login       # approve the factory in T3 with full access (OAuth); saves ~/.config/factory/t3-token
factory doctor      # run from the target repo, or pass --repo <dir>; all lines must be ✓
```

## Configure

Precedence: CLI flags > `<repo>/.factory/config.json` > defaults. `defaultModel` is required. Models are validated against `pi --list-models` (both `model` and `provider/model` work).

```json
{
  "defaultModel": "provider/model",
  "models": { "reviewer": "provider/other-model" },
  "maxParallelPackages": 3,
  "supervisorIntervalMinutes": 5,
  "stuckThresholdMinutes": 10,
  "maxReviewCycles": 3,
  "maxAcceptanceRejections": 3,
  "maxAttempts": 3,
  "maxFeatureReviewRounds": 2,
  "dashboardPort": 8790,
  "t3": {
    "providerInstance": "factory-pi",
    "endpoint": "http://127.0.0.1:3773/mcp",
    "tokenFile": "~/.config/factory/t3-token"
  }
}
```

Everything except `defaultModel` shows its default value. Role keys under `models`: `supervisor`, `implementor`, `reviewer`, `acceptor`, `featureReviewer` (falls back to `reviewer`).

Optional keys: `verification` (free text: how to start services, emulators, test accounts; every agent's brief gets it as "Verification environment") and `standards` (repo-relative paths of the standards documents; replaces auto-detection of `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `docs/CONTRIBUTING.md`, `.specify/memory/constitution.md`, `.github/copilot-instructions.md`). Every brief lists the standards documents, and the Reviewers check against them. `maxFeatureReviewRounds` is also `--max-feature-review <n>`. `factory doctor` fails when a configured `standards` path is missing.

## Commands

```
factory login                   approve the factory in T3 (full access) and save its token
factory run <feature-dir>...    start or resume runs, one feature after another (foreground; this is the core and serves the dashboard)
factory status [<feature-dir>]  read run state from .factory/ (--json for raw state); core need not be running
factory stop [<feature-dir>]    SIGTERM the core, wait until the run is `stopped`
factory doctor                  check the environment
```

Flags: `--repo <dir>` `--json` `--model <m>` `--model-supervisor|-implementor|-reviewer|-acceptor <m>` `--max-parallel <n>` `--interval <min>` `--stuck <min>` `--max-review <n>` `--max-accept <n>` `--max-attempts <n>` `--max-feature-review <n>` `--port <n>`.

Exit codes: 0 success, 1 preflight/validation failure, 2 run ended with parked packages, 3 run ended `ended_incomplete`: everything merged, but something is open, waived, not verified or undecided (a queue exits with the most severe: 1 > 2 > 3 > 0).

```bash
cd ~/code/myproject
factory run specs/001-user-auth --model provider/cheap-model --model-reviewer provider/strong-model
factory run specs/001-user-auth specs/002-billing specs/003-export   # a queue: one after another
```

## Watch

- **T3**: every agent is a thread named `WPxx - Role`, plus `Supervisor`, grouped per run (needs T3 Labs → thread groups). `factory run` prints the Supervisor's link.
- **Dashboard**: `http://127.0.0.1:8790/` (`--port` / `dashboardPort`). Read-only, bound to 127.0.0.1 only.
- **Files**: `factory status`, or read `.factory/` directly.

![Dashboard, Work packages tab (sample data)](docs/dashboard-work-packages.png)

## Run folder

`<repo>/.factory/` is excluded from git. The core is the only writer.

```
.factory/
├── config.json              optional project config
├── prompts/<role>.md        optional prompt overrides
└── <run-id>/                feature dir name, e.g. 001-user-auth
    ├── state.json           written atomically
    ├── actions.jsonl        Supervisor actions, with reasons
    ├── messages.jsonl       all messages
    ├── boards/<WPxx>.md     per-package message boards
    ├── ledger.jsonl         requirement reports, append-only
    ├── report.md            final report
    ├── core.pid while the core runs (socket: $XDG_RUNTIME_DIR or tmp, factory-<hash>.sock)
    └── worktrees/<WPxx>-a<n>/
```

Logs, boards, reports and unmerged branches are never deleted by cleanup.

## Requirements and decisions

At start the core extracts requirement ids from `spec.md` (FR-, SC- and scenario ids) and `contracts/`. Duplicate ids fail the run with exit 1; a spec without ids only warns. Each package reports every requirement assigned to it in `ledger.jsonl` as `met` (with evidence), `not_met` or `not_verifiable` (both with a reason). A requirement's status is derived from the latest entries.

When an agent hits something the spec or its brief can't settle, it asks with `request_decision`. The Supervisor answers with `decide`: it may choose an option, waive named requirements, or let tasks stay open. Everything it waived or left open is reported, never silent.

A run that merged everything but has waived, not-met, not-verifiable or open items, or undecided requests, ends `ended_incomplete` (exit 3). `factory status` shows the counts.

## Feature review and verification

After the last package merges, the core starts a Feature Reviewer (`Feature - Reviewer` in T3) that reviews the whole feature: consistency across packages, duplicated code, stray files, standards, release order. Its findings are fixed by task-less fix packages or settled by a Supervisor decision, for up to `maxFeatureReviewRounds` rounds; an unresolved major finding at the limit makes the run `ended_incomplete`. Its prompt is `prompts/feature-review.md`.

At planning the Supervisor also records how each requirement will be verified. Requirements that cannot be verified in this environment are verification gaps, and each needs a decision.

At handoff the Reviewer gets the changed files, with files no task names marked unplanned. It cannot approve until each one is justified (`unplannedFiles`) or named in a finding.

## Reading `report.md`

The Supervisor's narrative comes first, then generated sections (empty ones are left out): **Outcome** (status and why it isn't `finished`), **Requirements** (every id with derived status, packages and latest evidence or reason), **Not verified**, **Open tasks**, **Decisions made by the Supervisor**, **Open decision requests**, **Spec changed** (when `spec.md` changed since the run started), **Verification gaps** (with the decision, if any), **Feature review** (every round, and unresolved findings), **Release notes** (what to release or deploy together) and **Standards documents**. Trust the generated sections over the narrative.

## Recovery / resume

Run the same `factory run <feature-dir>...` again. In a queue, features already delivered (no open tasks) are skipped, and the queue stops at the first run that ends parked. The core re-adopts threads that are still alive, marks the rest terminated, and wakes the Supervisor with a reconciliation report. Ctrl-C / SIGTERM / `factory stop` interrupts and archives threads, persists state and exits 0. Parked packages and their branches are kept for you to inspect.

## Prompt overrides

Put `<repo>/.factory/prompts/<role>.md` (`supervisor`, `implementor`, `reviewer`, `acceptor`, `feature-review`) to replace the built-in prompt in `prompts/`.

## Headless on a remote host

Run everything on the remote: pi, T3 (`t3 serve`/`t3 service`), the factory, and the target repo.

```bash
ssh -L 8790:127.0.0.1:8790 remote       # dashboard on your laptop at http://127.0.0.1:8790/
tmux new -s factory 'cd ~/code/myproject && factory run specs/001-user-auth'
```

Or run the core under systemd (a user unit with `WorkingDirectory=` the repo and `ExecStart=factory run specs/001-user-auth`, `Restart=on-failure`; resume is automatic). The dashboard never binds beyond 127.0.0.1, so tunnel it.

## How it works

```
factory run ──> core (single writer, rules in code)
                 ├─ T3 MCP ──> pi threads: Supervisor, WPxx Implementor/Reviewer/Acceptor
                 │               └─ factory pi extension (role prompt, role tools) ──unix socket──> core
                 ├─ git worktree per attempt, merge only reviewed+accepted exact SHAs, one at a time
                 └─ .factory/<run-id>/ state + logs ──> factory status, dashboard
pipeline per package: implement -> review (<= maxReviewCycles) -> accept (<= maxAcceptanceRejections) -> merge
```

Tools reject rule breaks and return `allowedNext`.

## Tests

```bash
npm test                 # unit + integration, node:test, fake host, no LLM or T3
npm run typecheck
npm run test:platform    # opt-in (FACTORY_PLATFORM_TESTS=1): live T3 + pi, costs cheap-model tokens
```

## Limitations

- Validated end to end on T3 Code 0.1.16 + pi 1.8.0: see quickstart.md § Results.
- T3 issues no refresh tokens: rerun `factory login` when the token expires.
- pi 1.8 emits no retry events, so provider trouble is not visible to the watchdog beyond inactivity.
- Dashboard is local and read-only.
