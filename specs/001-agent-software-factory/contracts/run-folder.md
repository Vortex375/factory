# Contract: Run Folder Layout & Formats

The run folder is `<repo>/.factory/`. It is excluded from git through `.git/info/exclude`, so the user's `.gitignore` is not touched.

```
.factory/
├── config.json                  # project-level Config (optional; data-model § Config)
├── prompts/<role>.md            # optional overrides of the built-in role prompts (FR-093)
└── <run-id>/
    ├── state.json               # Run (data-model). Written atomically: write tmp, fsync, rename
    ├── actions.jsonl            # SupervisorAction, one per line, append-only
    ├── messages.jsonl           # Message, one per line, append-only
    ├── boards/<WPxx>.md         # message boards (format below)
    ├── report.md                # final run report (finish_run)
    ├── core.pid / core.sock     # present while the core runs
    └── worktrees/<WPxx>-a<n>/   # attempt worktrees (git worktree add)
```

**Rules**:
- **Single writer.** Only the core process writes the files above. `factory status` and the dashboard only read them.
- **Resume.** `state.json` plus the two JSONL logs hold everything needed to resume (FR-004, SC-008).
- **Kept on cleanup.** Logs, boards and reports are never deleted. Worktrees are removed by cleanup. Branches of packages that were not merged are kept (FR-058).

**Board format**: append-only markdown.

```markdown
# WP03 — <title>

<brief>

---
### 2026-12-17T22:41:05Z · Reviewer · attempt 1 · findings
- **major** — src/x.ts:42 — <text>
- **minor** — <text>
```

**Thread binding records** live outside the repository, at `$XDG_STATE_HOME/factory/threads/<threadId>.json` (default `~/.local/state/factory/threads/`). Each holds `{ "socket": "<abs path>/core.sock", "runId": "<run-id>" }`. The core writes one before a thread's first message and deletes it when the thread is terminated.
