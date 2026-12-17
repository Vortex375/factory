# Contract: SessionHost (core → T3 Code)

This is the only interface the core uses to run agents. It has two implementations:
- `T3Host`: production, over T3's MCP endpoint (research R1).
- `FakeHost`: for tests (Constitution V). It records calls and lets a test drive agent behaviour by calling the core API.

| Method | Semantics | T3 MCP mapping |
|---|---|---|
| `ensureProject(repoRoot) → projectId` | Idempotent. | `t3_project_list`, then `t3_project_create` if missing |
| `launch({ projectId, title, model, worktreePath?, groupId }) → { threadId, link }` | Starts the thread **idle** in full access. | `t3_thread_launch` with `modelSelection {instanceId: providerInstance, model}`, `runtimeMode:"full-access"`, `workspaceStrategy` = `existing_worktree`+`worktreePath` (or `root` for the Supervisor), no `message`; then `t3_thread_group` |
| `send(threadId, text)` | Wakes an idle thread, or queues a new turn for a busy one. Never interrupts. | `t3_thread_send` with `mode:"queue"` |
| `status(threadId) → { alive, running, title, error? }` | Used by the 30 s crash poll and the title check (R5, R6). | `t3_thread_read` (`view:"activity"`, limit 1) |
| `transcript(threadId, view, cursor?)` | For `read_transcript`. | `t3_thread_read` |
| `rename(threadId, title)` | | `t3_thread_update` with `action:"rename"` |
| `terminate(threadId)` | Interrupts. If the thread is still running after 30 s, force-stops it. Then archives it; the transcript is kept (FR-073). | `t3_thread_interrupt`, then `t3_thread_force_stop`, then `t3_thread_organize` with `action:"archive"` |

**Errors**: if the host is unreachable or authentication fails, it throws `HostUnavailable`. The core then sets the run to `paused_host` and retries with backoff (R7).
