# Contract delta: Configuration and CLI

Changes to `.factory/config.json` and [002 contracts/cli.md](../../002-verifiable-delivery/contracts/cli.md).

| Key | Type | Default | Meaning |
|---|---|---|---|
| `maxFeatureReviewRounds` | integer ≥ 1 | `2` | Feature-review rounds per run. Flag: `--max-feature-review <n>`. |
| `verification` | string | absent | Free text describing the verification environment: how to start services, emulators, test accounts. Given verbatim to every agent. |
| `standards` | string[] | auto-detected | Repository-relative paths of the standards documents. Replaces auto-detection. |
| `models.featureReviewer` | string | `models.reviewer`, else `defaultModel` | Model for the feature reviewer. |

Auto-detection keeps the existing ones of: `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `GLOSSARY.md`, `CONTRIBUTING.md`, `docs/CONTRIBUTING.md`, `.specify/memory/constitution.md`, `.github/copilot-instructions.md`.

Prompt override: `<repo>/.factory/prompts/feature-review.md` overrides the built-in `prompts/feature-review.md`, like the other role prompts.

## `factory doctor`

Adds: a configured `standards` path that does not exist is a `✗`, naming the path. A missing `verification` entry is a note, not a failure.

## `factory status`

Adds: the feature-review round and its unresolved findings; verification gaps with decided or undecided.
