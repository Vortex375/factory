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
  "dashboardPort": 8790,
  "t3": {
    "providerInstance": "factory-pi",
    "endpoint": "http://127.0.0.1:3773/mcp",
    "tokenFile": "~/.config/factory/t3-token"
  }
}
```

Everything except `defaultModel` shows its default value. Role keys under `models`: `supervisor`, `implementor`, `reviewer`, `acceptor`.

## Commands

```
factory login                   approve the factory in T3 (full access) and save its token
factory run <feature-dir>...    start or resume runs, one feature after another (foreground; this is the core and serves the dashboard)
factory status [<feature-dir>]  read run state from .factory/ (--json for raw state); core need not be running
factory stop [<feature-dir>]    SIGTERM the core, wait until the run is `stopped`
factory doctor                  check the environment
```

Flags: `--repo <dir>` `--json` `--model <m>` `--model-supervisor|-implementor|-reviewer|-acceptor <m>` `--max-parallel <n>` `--interval <min>` `--stuck <min>` `--max-review <n>` `--max-accept <n>` `--max-attempts <n>` `--port <n>`.

Exit codes: 0 success, 1 preflight/validation failure, 2 run ended with parked packages.

```bash
cd ~/code/myproject
factory run specs/001-user-auth --model provider/cheap-model --model-reviewer provider/strong-model
factory run specs/001-user-auth specs/002-billing specs/003-export   # a queue: one after another
```

## Watch

- **T3**: every agent is a thread named `WPxx - Role`, plus `Supervisor`, grouped per run (needs T3 Labs → thread groups). `factory run` prints the Supervisor's link.
- **Dashboard**: `http://127.0.0.1:8790/` (`--port` / `dashboardPort`). Read-only, bound to 127.0.0.1 only.
- **Files**: `factory status`, or read `.factory/` directly.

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
    ├── report.md            final report
    ├── core.pid / core.sock while the core runs
    └── worktrees/<WPxx>-a<n>/
```

Logs, boards, reports and unmerged branches are never deleted by cleanup.

## Recovery / resume

Run the same `factory run <feature-dir>...` again. In a queue, features already delivered (no open tasks) are skipped, and the queue stops at the first run that ends parked. The core re-adopts threads that are still alive, marks the rest terminated, and wakes the Supervisor with a reconciliation report. Ctrl-C / SIGTERM / `factory stop` interrupts and archives threads, persists state and exits 0. Parked packages and their branches are kept for you to inspect.

## Prompt overrides

Put `<repo>/.factory/prompts/<role>.md` (`supervisor`, `implementor`, `reviewer`, `acceptor`) to replace the built-in prompt in `prompts/`.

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
