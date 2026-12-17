# Contract: Dashboard

The core serves the dashboard at `http://127.0.0.1:<dashboardPort>/`. It is read-only and never binds to another interface (FR-082).

| Path | Response |
|---|---|
| `GET /` | A single static HTML page (`src/dashboard/index.html`, vanilla JavaScript). |
| `GET /api/snapshot` | The current snapshot (below) as JSON. |
| `GET /api/events` | `text/event-stream`. Sends one `snapshot` event when the client connects, then another after every state change, debounced to 250 ms (FR-081, ≤ 5 s). |
| `GET /api/boards/<packageId>` | The board's markdown (`text/markdown`). |

**Snapshot** (derived from state; nothing extra is stored):

```
{
  run: { id, status, baseBranch, startedAt, endedAt? },
  counts: { activePackages, agentsByRole: { supervisor, implementor, reviewer, acceptor } },
  packages: [{ id, title, state, ready, phase?, attempt?, reviewCycles?, acceptanceRejections?,
               startedAt?, finishedAt?, tasks: [{ id, done, text }] }],
  agents: [{ id, title, role, packageId?, attempt?, state, lastActivityAt, link }],   // non-terminated agents
  actions: SupervisorAction[]   // newest first, the last 200
}
```

**Page sections**:
- Counts bar.
- Packages table, with tasks expandable per package.
- Agents table. Each title links to its T3 thread.
- Supervisor action log.
- A board viewer for the selected package.
