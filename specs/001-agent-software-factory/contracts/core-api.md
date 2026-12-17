# Contract: Core Local API (extension ↔ core)

The core serves HTTP/1.1 with JSON bodies over a Unix socket at `.factory/<run>/core.sock`. The extension finds the socket through its binding record, `$XDG_STATE_HOME/factory/threads/<T3CODE_THREAD_ID>.json`, which contains `{ socket, runId }` (research R2).

Every request carries the header `X-Factory-Thread: <threadId>`. The core maps the thread id to an agent and rejects unknown or terminated threads with `403`.

| Method & path | Body | Response |
|---|---|---|
| `GET /v1/me` | — | `{ role, packageId?, attempt?, title, systemPrompt, tools: string[] }`. The extension appends `systemPrompt` in `before_agent_start` and applies `tools` through `setActiveTools`. |
| `POST /v1/events` | `{ type, at, detail? }` | `204`. `type` is one of `agent_start`, `agent_settled`, `tool_start`, `tool_end`, `message_end`, `retry_start`, `retry_end`, `session_shutdown`. These update `lastActivityAt` and the agent's state. |
| `POST /v1/tools/<name>` | the tool's params ([factory-tools.md](./factory-tools.md)) | The tool result. Invalid calls get `{ ok:false, error, allowedNext }` with HTTP 200, so the model sees why. |

**If the core is unreachable** (the run is stopped, or this is not a factory thread):
- `/v1/me` failing leaves the session as a plain pi session: no factory tools, and no role prompt.
- A tool call returns `{ ok:false, error:"factory core unreachable" }`.
