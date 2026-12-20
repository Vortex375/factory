# factory

factory takes a feature you've specified with [speckit](https://github.com/github/spec-kit) (`spec.md` + `tasks.md`) and builds it without you. It cuts the tasks into work packages and hands each one to a small crew of AI agents. The **Implementor** writes the code, the **Reviewer** reads it, and the **Acceptor** tries it out the way a user would before merging it. Above them sits a **Supervisor**, which plans the packages, runs several at once and steps in when one gets stuck.

Agents only make judgement calls. Who works on what, in which order, how many retries are allowed and when code may merge are rules in factory's own code, so no agent can skip a review or merge something nobody approved. Each agent works in its own [T3 Code](https://github.com/pingdotgg/t3code) thread where you can watch it. When the run ends you get a report that says plainly what got delivered and what didn't.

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

`factory run` stays in the foreground and prints a link to the Supervisor in T3. Leave it running. It exits once the feature is delivered or there's nothing left it can do, and prints where the run's report is. To queue several features, list them all:

```bash
factory run specs/001-user-auth specs/002-billing specs/003-export
```

Most of the work is fine on a cheap model. Put a stronger one where judgement matters:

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

You'll leave a run alone for hours, so the result has to be something you can trust. factory keeps a record of everything that could otherwise slip by.

**Requirements.** At startup factory pulls the requirement ids out of `spec.md` (FR-, SC- and scenario ids) and `contracts/`. Each package then reports every requirement it owns as met, with evidence, or as not met or not verifiable, with a reason. Duplicate ids stop the run. A spec with no ids still runs, but you lose this tracking.

**Decisions.** Specs are rarely complete. When an agent runs into a question the spec doesn't answer, it asks the Supervisor instead of guessing or waiting for you. The Supervisor can pick an option, accept that a requirement won't be met, or leave a task open. The run keeps moving while you're away, and the report lists every one of these decisions so you can check or reverse them later.

**Verification.** Before work starts, the Supervisor writes down how each requirement will be checked. Anything your environment can't check (no emulator, no test account) becomes a gap that gets its own decision and shows up in the report. The `verification` setting is where you tell the agents how to start services and which test accounts to use.

**Reviews.** Reviewers are shown every changed file that no task asked for, and won't approve until each one is explained. Once the last package has merged, a **Feature Reviewer** reads the whole feature. It checks consistency between packages, duplicated code, stray files and your project's standards, and notes what has to be released together. Its findings get fixed or decided on, for a limited number of rounds.

**Failures.** A package that fails review or acceptance too many times starts over from scratch. If its last attempt fails too, it gets *parked*. Its branch is left exactly as it was, along with a write-up of what was tried and what a human needs to decide. Packages that don't depend on it carry on.

## Reading the result

Each run writes `.factory/<feature>/report.md`. The Supervisor's summary comes first, then the sections factory generates from its own records (empty ones are skipped):

- **Outcome**: how the run ended, and why if it isn't `finished`
- **Requirements**: every id with its status, packages and latest evidence or reason
- **Not verified**, **Open tasks**, **Verification gaps**
- **Decisions made by the Supervisor** and **Open decision requests**
- **Spec changed**: when `spec.md` was edited during the run
- **Feature review**: every round and any unresolved findings
- **Release notes**: what must be released or deployed together
- **Standards documents** the work was checked against

When the summary and the generated sections disagree, believe the generated sections.

`factory run` tells you how the run ended through its exit code:

| Exit | Meaning |
|---|---|
| 0 | Delivered: everything merged and verified |
| 3 | Merged, but incomplete: something is open, waived, not verified, undecided, or a major feature review finding is unresolved |
| 2 | Some packages were parked and need you |
| 1 | The run couldn't start (setup or validation problem) |

A queue of features exits with the most severe result (1 > 2 > 3 > 0).

## Stopping and resuming

Press Ctrl-C or run `factory stop` whenever you like. factory saves its state, closes the agent threads and exits cleanly. Run the same `factory run` command again to continue. It picks the live agents back up, accounts for the ones that died, and lets the Supervisor take it from there. In a queue, already-delivered features are skipped, and the queue halts at the first feature that ends with parked packages.

Your uncommitted changes are never touched. Logs, reports and unmerged branches are never deleted either.

## Configuration

Settings come from command-line flags first, then `<repo>/.factory/config.json`, then defaults. Only `defaultModel` is required. Models can be written as `model` or `provider/model` and are checked against `pi --list-models`.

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

Apart from `defaultModel`, every value above is the default.

- `models`: a model per role: `supervisor`, `implementor`, `reviewer`, `acceptor`, `featureReviewer` (uses `reviewer` if unset).
- `verification`: free text telling every agent how to start services, emulators or which test accounts to use.
- `standards`: paths to your project's standards documents. Reviewers check the work against them. By default the factory finds `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `docs/CONTRIBUTING.md`, `.specify/memory/constitution.md` and `.github/copilot-instructions.md`. `factory doctor` fails if a listed path is missing.
- **Prompts**: drop a file at `<repo>/.factory/prompts/<role>.md` (`supervisor`, `implementor`, `reviewer`, `acceptor`, `feature-review`) to replace a built-in prompt from [prompts/](prompts/).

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

Run all of it on the remote machine: pi, T3 (`t3 serve` or `t3 service`), factory and the target repo. The dashboard only listens on 127.0.0.1, so tunnel it:

```bash
ssh -L 8790:127.0.0.1:8790 remote       # dashboard on your laptop at http://127.0.0.1:8790/
tmux new -s factory 'cd ~/code/myproject && factory run specs/001-user-auth'
```

You can also run it as a systemd user unit (`WorkingDirectory=` your repo, `ExecStart=factory run specs/001-user-auth`, `Restart=on-failure`). It resumes on its own after a restart.

## Limitations

- Tested end to end on T3 Code 0.1.16 and pi 1.8.0 (see [the test results](specs/003-thorough-verification/quickstart.md#results)).
- T3 tokens can't be refreshed: run `factory login` again when yours expires.
- pi 1.8 doesn't report provider retries, so factory only notices provider trouble once an agent goes quiet.
- The dashboard is local and read-only.

## Contributing

See [AGENTS.md](AGENTS.md) for conventions, architecture and tests.
