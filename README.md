# factory

factory takes a feature specified with [speckit](https://github.com/github/spec-kit) (`spec.md` + `tasks.md`) and implements it on its own. It splits the tasks into work packages, and each package goes through a small team of AI agents: an **Implementor** writes it, a **Reviewer** reviews it, an **Acceptor** tests it like a user would and merges it. A **Supervisor** plans the packages, runs them in parallel and steps in when something gets stuck.

The agents only make judgement calls. The rules (who works on what, in which order, how many retries, when something may merge) are enforced by the factory itself, so an agent can't skip a review or merge unapproved code. You can watch every agent at work in [T3 Code](https://github.com/pingdotgg/t3code), and at the end you get a report that tells you plainly what was delivered and what wasn't.

## What you need

- Node >= 22.19, git >= 2.40
- [pi](https://github.com/badlogic/pi-mono) >= 1.8 with at least one model configured (`pi --list-models`)
- T3 Code >= 0.1.16 running (desktop app, `t3 serve` or `t3 service`)
- A target project that is a git repository, checked out on the branch you want the feature merged into, with no uncommitted changes outside `.factory/`

## Setup

**[docs/first-start.md](docs/first-start.md)** walks you through it step by step. In short:

```bash
npm install && npm link
# In T3 → Settings → Providers, add a Pi instance `factory-pi`
# with Launch arguments `-e <this checkout>/src/extension/index.ts`
factory login       # approve the factory in T3 (full access); saves ~/.config/factory/t3-token
factory doctor      # run in your target repo (or pass --repo <dir>); every line must be ✓
```

## Your first run

```bash
cd ~/code/myproject
factory run specs/001-user-auth
```

`factory run` stays in the foreground and prints a link to the Supervisor in T3. Leave it running; it finishes when the feature is delivered or nothing more can be done, and prints the path of the run's report. To run several features one after another, list them all:

```bash
factory run specs/001-user-auth specs/002-billing specs/003-export
```

Use a cheap model for most of the work and a stronger one where judgement matters:

```bash
factory run specs/001-user-auth --model provider/cheap-model --model-reviewer provider/strong-model
```

## Watching a run

- **T3**: every agent is its own thread, named after its package and role (`WP03 - Implementor`, `Supervisor`), grouped per run. Turn on T3 Labs → thread groups to see the grouping.
- **Dashboard**: open `http://127.0.0.1:8790/` for an overview of packages, requirements and decisions. It is read-only and only reachable from your machine.
- **Terminal**: `factory status` shows where a run stands, even when `factory run` isn't running.

![A run in T3: the Supervisor thread, with each package's agents grouped beside it](docs/t3-supervisor.png)

![Dashboard, Work packages tab (sample data)](docs/dashboard-work-packages.png)

## How the factory keeps you informed

An unattended run is only useful if you can trust its result. factory is built so that nothing gets dropped quietly.

**Every requirement is tracked.** At the start the factory collects the requirement ids from `spec.md` (FR-, SC- and scenario ids) and `contracts/`. Every package must report each of its requirements as met (with evidence), not met or not verifiable (with a reason). A spec without ids still runs, but you lose this tracking; duplicate ids stop the run.

**The Supervisor decides so the run doesn't stall.** Specs are rarely complete. When an agent hits a question the spec doesn't answer, it doesn't guess and doesn't wait for you: it asks the Supervisor. The Supervisor can pick an option, accept that a requirement won't be met, or leave a task open. That keeps the run moving while you're away, and every such decision is listed in the report so you can review or reverse it afterwards.

**Verification is planned up front.** The Supervisor records how each requirement will be checked. If something can't be checked in your environment (no emulator, no test account), that gap is decided on and reported. Use the `verification` setting to tell the agents how to start services or which test accounts to use.

**Reviews look for surprises.** Reviewers see which changed files no task asked for, and must have each one explained before approving. After the last package merges, a **Feature Reviewer** looks at the feature as a whole: consistency across packages, duplicated code, stray files, your project's standards, and what has to be released together. Its findings are fixed or decided on, for a limited number of rounds.

**Failures are kept for you.** A package that fails its review or acceptance too often is retried from scratch. After the last attempt it is *parked*: its branch stays as it is, with a write-up of what was tried and what a human should decide. Packages that don't depend on it carry on.

## Reading the result

Each run writes `.factory/<feature>/report.md`. It opens with the Supervisor's summary, followed by sections the factory generates from its records (empty ones are left out):

- **Outcome**: how the run ended, and why if it isn't `finished`
- **Requirements**: every id with its status, packages and latest evidence or reason
- **Not verified**, **Open tasks**, **Verification gaps**
- **Decisions made by the Supervisor** and **Open decision requests**
- **Spec changed**: when `spec.md` was edited during the run
- **Feature review**: every round and any unresolved findings
- **Release notes**: what must be released or deployed together
- **Standards documents** the work was checked against

If the summary and the generated sections disagree, trust the generated sections.

A run ends in one of these ways, which `factory run` also reports as its exit code:

| Exit | Meaning |
|---|---|
| 0 | Delivered: everything merged and verified |
| 3 | Merged, but incomplete: something is open, waived, not verified, undecided, or a major feature review finding is unresolved |
| 2 | Some packages were parked and need you |
| 1 | The run couldn't start (setup or validation problem) |

A queue of features exits with the most severe result (1 > 2 > 3 > 0).

## Stopping and resuming

Press Ctrl-C or run `factory stop` at any time. The factory saves its state, closes the agent threads and exits cleanly. To continue, run the same `factory run` command again: it picks up live agents, accounts for the ones that are gone, and lets the Supervisor carry on. In a queue, features already delivered are skipped, and the queue stops at the first feature that ends with parked packages.

factory never touches your uncommitted changes, and never deletes logs, reports or unmerged branches.

## Configuration

Settings come from command-line flags, then `<repo>/.factory/config.json`, then defaults. Only `defaultModel` is required. Models can be written as `model` or `provider/model` and are checked against `pi --list-models`.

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

All values shown other than `defaultModel` are the defaults.

- `models`: a model per role: `supervisor`, `implementor`, `reviewer`, `acceptor`, `featureReviewer` (uses `reviewer` if unset).
- `verification`: free text telling every agent how to start services, emulators or which test accounts to use.
- `standards`: paths to your project's standards documents. Reviewers check the work against them. By default the factory finds `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `docs/CONTRIBUTING.md`, `.specify/memory/constitution.md` and `.github/copilot-instructions.md`. `factory doctor` fails if a listed path is missing.
- **Prompts**: put `<repo>/.factory/prompts/<role>.md` (`supervisor`, `implementor`, `reviewer`, `acceptor`, `feature-review`) to replace a built-in prompt from [prompts/](prompts/).

## Commands

```
factory login                   approve the factory in T3 and save its token
factory run <feature-dir>...    start or resume runs, one feature after another; serves the dashboard
factory status [<feature-dir>]  show run state (--json for raw state)
factory stop [<feature-dir>]    stop the running factory and wait until it has saved its state
factory doctor                  check the environment
```

Flags: `--repo <dir>` `--json` `--model <m>` `--model-supervisor|-implementor|-reviewer|-acceptor <m>` `--max-parallel <n>` `--interval <min>` `--stuck <min>` `--max-review <n>` `--max-accept <n>` `--max-attempts <n>` `--max-feature-review <n>` `--port <n>`.

## Files

Everything a run produces lives in `<repo>/.factory/`, which git ignores:

```
.factory/
├── config.json             your project config (optional)
├── prompts/<role>.md       your prompt overrides (optional)
└── <feature>/              e.g. 001-user-auth
    ├── report.md           the final report
    ├── state.json          current run state
    ├── actions.jsonl       every Supervisor action, with its reason
    ├── messages.jsonl      every message between agents
    ├── boards/<WPxx>.md    each package's conversation
    ├── ledger.jsonl        requirement reports
    └── worktrees/          one git worktree per package attempt
```

## Running on a remote host

Run everything on the remote machine: pi, T3 (`t3 serve` or `t3 service`), the factory and the target repo. The dashboard only listens on 127.0.0.1, so tunnel it:

```bash
ssh -L 8790:127.0.0.1:8790 remote       # dashboard on your laptop at http://127.0.0.1:8790/
tmux new -s factory 'cd ~/code/myproject && factory run specs/001-user-auth'
```

Or run it as a systemd user unit (`WorkingDirectory=` your repo, `ExecStart=factory run specs/001-user-auth`, `Restart=on-failure`); it resumes by itself after a restart.

## Limitations

- Tested end to end on T3 Code 0.1.16 and pi 1.8.0 (see [the test results](specs/003-thorough-verification/quickstart.md#results)).
- T3 tokens can't be refreshed: run `factory login` again when yours expires.
- pi 1.8 doesn't report provider retries, so the factory only notices provider trouble when an agent goes quiet.
- The dashboard is local and read-only.

## Contributing

See [AGENTS.md](AGENTS.md) for conventions, architecture and tests.
