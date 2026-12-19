import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { readLedger, requirementStatus } from "./ledger.ts";
import { currentAttempt, isReady } from "./machine.ts";
import { onChange, readBoard, readJsonl } from "./store.ts";
import type { RunPaths } from "./store.ts";
import { ROLES } from "./types.ts";
import type { LedgerEntry, Run, SupervisorAction } from "./types.ts";

/** Snapshot per contracts/dashboard.md. `actions` are in file order (oldest first). */
export function buildSnapshot(run: Run, actions: SupervisorAction[], ledger: LedgerEntry[] = []) {
  const status = requirementStatus(run, ledger);
  const live = run.agents.filter((a) => a.state !== "terminated");
  return {
    run: { id: run.id, status: run.status, baseBranch: run.baseBranch, startedAt: run.startedAt, endedAt: run.endedAt },
    counts: {
      activePackages: run.packages.filter((p) => p.state === "in_progress").length,
      agentsByRole: Object.fromEntries(ROLES.map((r) => [r, live.filter((a) => a.role === r).length])),
    },
    requirements: (run.requirements ?? []).map((r) => {
      const l = ledger.findLast((e) => e.requirementId === r.id);
      return {
        id: r.id, kind: r.kind, text: r.text, status: status.get(r.id)!,
        packages: run.packages.filter((p) => p.requirementIds?.includes(r.id)).map((p) => p.id),
        ...(l ? { latest: { role: l.role, status: l.status, evidence: l.evidence, reason: l.reason, at: l.at } } : {}),
      };
    }),
    openTasks: run.tasks.filter((t) => !t.done && t.openReason).map((t) => ({ id: t.id, packageId: t.packageId, reason: t.openReason, decisionId: t.decisionId })),
    featureReviews: (run.featureReviews ?? []).map((r) => ({
      round: r.round, state: r.state, summary: r.summary,
      findings: r.findings.map((f) => ({ id: f.id, severity: f.severity, text: f.text, locations: f.locations, resolvedBy: f.resolvedBy })),
    })),
    verification: (run.verification ?? []).map((e) => ({ ...e, decided: !!e.gapDecisionId })),
    decisions: (run.decisions ?? []).map((d) => ({
      id: d.id, packageId: d.packageId, state: d.state, question: d.question, options: d.options, choice: d.choice, reasoning: d.reasoning,
      waiveRequirements: d.waiveRequirements, allowOpenTasks: d.allowOpenTasks, raisedAt: d.raisedAt, decidedAt: d.decidedAt,
    })),
    packages: run.packages.map((p) => {
      const at = currentAttempt(p);
      return {
        id: p.id, title: p.title, requirementIds: p.requirementIds ?? [], state: p.state, ready: isReady(run, p.id),
        phase: at?.phase, attempt: at?.n, reviewCycles: at?.reviewCycles, acceptanceRejections: at?.acceptanceRejections,
        startedAt: p.startedAt, finishedAt: p.finishedAt,
        tasks: p.taskIds.map((id) => run.tasks.find((t) => t.id === id)).filter((t) => !!t).map((t) => ({ id: t.id, done: t.done, text: t.text })),
      };
    }),
    agents: live.map((a) => ({ id: a.id, title: a.title, role: a.role, packageId: a.packageId, attempt: a.attempt, state: a.state, lastActivityAt: a.lastActivityAt, link: a.link })),
    actions: actions.slice(-200).reverse(),
  };
}

export async function startDashboard(opts: { paths: RunPaths; port: number; getRun: () => Run }): Promise<{ url: string; close: () => Promise<void> }> {
  const { paths } = opts;
  const snapshot = () => buildSnapshot(opts.getRun(), readJsonl<SupervisorAction>(paths.actions), readLedger(paths));
  const html = join(import.meta.dirname, "..", "dashboard", "index.html");
  const clients = new Set<import("node:http").ServerResponse>();
  const send = (res: import("node:http").ServerResponse) => res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot())}\n\n`);

  let timer: NodeJS.Timeout | undefined;
  const off = onChange(() => {
    clearTimeout(timer);
    timer = setTimeout(() => clients.forEach((c) => send(c)), 250);
  });
  const keepalive = setInterval(() => clients.forEach((c) => c.write(": keepalive\n\n")), 15_000);

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const fail = (code: number) => { res.writeHead(code).end(); };
    try {
      if (req.method !== "GET") return fail(405);
      if (path === "/") return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(html));
      if (path === "/api/snapshot") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(snapshot()));
      if (path === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return send(res);
      }
      const m = /^\/api\/boards\/(WP\d+|FEATURE)$/.exec(path);
      if (m) {
        let md: string;
        try { md = readBoard(paths, m[1]); } catch { return fail(404); }
        return void res.writeHead(200, { "content-type": "text/markdown; charset=utf-8" }).end(md);
      }
      fail(404);
    } catch { if (!res.headersSent) fail(500); else res.end(); }
  });
  await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(opts.port, "127.0.0.1", ok); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return {
    url,
    close: () => new Promise<void>((ok) => {
      off(); clearTimeout(timer); clearInterval(keepalive);
      clients.forEach((c) => c.end());
      server.close(() => ok());
      server.closeAllConnections();
    }),
  };
}
