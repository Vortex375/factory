# Contract delta: CLI

Changes to [001 contracts/cli.md](../../001-agent-software-factory/contracts/cli.md).

**Exit codes**: adds `3`: the run ended `ended_incomplete` (everything merged, but something is open, waived, not verified or undecided). For a queue, the exit code is the most severe of its runs, in the order 1 > 2 > 3 > 0.

## `factory run <feature-dir>...`

- At start, the requirements are extracted from `spec.md` and `contracts/`. A duplicate id makes the command fail with exit 1, naming the id. When no requirement is found, the command prints `warning: no requirement identifiers in <feature>/spec.md` and continues.
- A queue continues after a run that ends `ended_incomplete`, and stops after `ended_parked`, as before.
- The final line is `Run <id> <status>`. For `ended_incomplete`, it adds a count, for example `(2 open tasks, 1 not verified, 1 waived)`.

## `factory status`

Adds one line each for requirements by status, open tasks, and open and decided decision requests.
