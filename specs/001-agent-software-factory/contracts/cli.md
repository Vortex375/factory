# Contract: CLI

Run the CLI as `factory <command>`. It's the `bin` of this package and runs on Node with type stripping. Commands run from inside the target repository unless `--repo` is given.

**Exit codes**:
- `0`: success.
- `1`: a preflight or validation failure. The message names the failing check or setting.
- `2`: the run ended with parked packages.

## `factory login`

T3's `/mcp` accepts only OAuth-approved MCP clients, and only those can carry the full-access ceiling. `login` runs T3's OAuth flow: dynamic client registration and PKCE, with the callback on a loopback port. It prints the approval URL and tries `xdg-open`, then writes the access token atomically to `t3.tokenFile` with mode 600. Exit 0 once saved, or 1 if approval is denied. T3 issues no refresh tokens, so rerun `login` when the token expires.

## `factory doctor`

Checks the environment and prints one line per check: `✓` or `✗`, the check's name, and how to fix it.

- `pi` is on PATH, version ≥ 1.8.
- The T3 MCP endpoint is reachable with the token in `t3.tokenFile`, and T3's version is ≥ 0.1.16.
- The T3 provider instance `t3.providerInstance` exists, uses driver `pi`, and its launchArgs load this extension. If not, the exact settings snippet is printed.
- Threads launched for the project run in full access.
- Every configured model appears in `pi --list-models`.
- The repository is a git repository, and `.factory/` is excluded through `.git/info/exclude`. The check adds the exclusion if it is missing.

## `factory run <feature-dir>... [options]`

Starts a new run, or **resumes** the existing non-finished run for that feature directory. The command stays in the foreground: it is the core process, and it serves the dashboard.

1. Run `doctor`'s checks, then the input validation (FR-002): `spec.md` and `tasks.md` exist and have at least one open task.
2. On a new run: record the base branch and its sha, snapshot the tasks, create the T3 group, and launch the Supervisor.
3. On resume: re-adopt agent threads that are still alive, mark the others as terminated, and wake the Supervisor with a reconciliation report.
4. Print the dashboard URL and the Supervisor's T3 link.

**Several feature directories** run one after another in the same process, in the given order, each as its own run. Every directory's `spec.md` and `tasks.md` must exist before the first one starts. A feature with no open tasks is skipped, so running the same list again resumes it. The queue stops at the first run that does not end `finished`, because later features may build on it. The command then exits with that run's code and names the features it did not start.

| Option | Config key |
|---|---|
| `--model <m>` | defaultModel |
| `--model-supervisor/-implementor/-reviewer/-acceptor <m>` | models.* |
| `--max-parallel <n>` | maxParallelPackages |
| `--interval <min>` | supervisorIntervalMinutes |
| `--stuck <min>` | stuckThresholdMinutes |
| `--max-review <n>` | maxReviewCycles |
| `--max-accept <n>` | maxAcceptanceRejections |
| `--max-attempts <n>` | maxAttempts |
| `--port <n>` | dashboardPort |

**Signals**: SIGINT and SIGTERM trigger a graceful stop:
1. Interrupt and archive all of the run's threads.
2. Persist state and set the run to `stopped`.
3. Exit with code 0. In a queue, the remaining features are not started.

## `factory status [<feature-dir>]`

Reads the run folder directly. The core does not need to be running (Constitution II). Prints the run status, each package with its state, phase, attempt and cycle counts, the active agents per role, and the last 10 Supervisor actions. `--json` prints the raw state.

## `factory stop [<feature-dir>]`

Sends SIGTERM to the pid in `core.pid` and waits until the run status is `stopped`.
