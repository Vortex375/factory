// Shared types and the tools every package role has (contracts/factory-tools.md § All package roles).
import { resolve } from "node:path";
import { changedFiles } from "../git.ts";
import { markChanged, pathsIn } from "../files.ts";
import { allowedNext } from "../machine.ts";
import type { Effect, Result } from "../machine.ts";
import type { createRouter } from "../router.ts";
import { appendAction, readBoard } from "../store.ts";
import type { RunPaths } from "../store.ts";
import type { Agent, Attempt, Decision, Run, WorkPackage } from "../types.ts";

export type ToolCtx = {
  state: { run: Run };
  router: ReturnType<typeof createRouter>;
  paths: RunPaths;
  clock: { now(): number };
  repoRoot: string;
  onSupervisorActivity?: () => void; // clears the lifecycle's pending wake
  mergeLock<T>(fn: () => Promise<T> | T): Promise<T>;
};
export type Call = {
  ctx: ToolCtx; run: Run; agent: Agent; wp: WorkPackage; att: Attempt;
  params: Record<string, any>; now: string; worktree: string;
};
export type Rejection = { ok: false; error: string; allowedNext: string[]; effects?: Effect[] }; // effects: e.g. wake, no state change
export type Success = { ok: true; result?: Record<string, unknown>; run?: Run; effects?: Effect[] };
export type Handler = (c: Call) => Promise<Success | Rejection> | Success | Rejection;

export const reject = (c: Call, error: string, effects?: Effect[]): Rejection =>
  ({ ok: false, error, allowedNext: allowedNext(c.run, c.wp.id, c.agent.role), ...(effects ? { effects } : {}) });
export const fromMachine = (r: Result, result?: Record<string, unknown>): Success | Rejection =>
  r.ok ? { ok: true, run: r.run, effects: r.effects, ...(result ? { result } : {}) } : r;
/** Files changed on the attempt branch since the base, marked planned/unplanned (research.md R7). */
export function changedOf(c: Call): { path: string; planned?: boolean }[] {
  const fixes = c.wp.fixes ?? [];
  const named = fixes.length
    ? (c.run.featureReviews ?? []).flatMap((r) => r.findings).filter((f) => fixes.includes(f.id)).flatMap((f) => f.locations.map((l) => l.replace(/:\d+(-\d+)?$/, "")))
    : c.run.tasks.filter((t) => c.wp.taskIds.includes(t.id)).flatMap((t) => pathsIn(t.text));
  return markChanged(changedFiles(c.worktree, c.run.baseBranch), named);
}
export const worktreeOf = (repoRoot: string, att: Attempt) => resolve(repoRoot, att.worktreePath);

export const common: Record<string, Handler> = {
  board_read: (c) => ({
    ok: true,
    result: { board: readBoard(c.ctx.paths, c.wp.id), brief: c.wp.brief, amendments: c.wp.amendments },
  }),
  board_post: (c) => ({
    ok: true,
    effects: [{ type: "board", packageId: c.wp.id, entry: { at: c.now, author: c.agent.role, attempt: c.att.n, kind: c.params.kind, body: c.params.text } }],
  }),
  request_decision(c) {
    const { question, context } = c.params;
    const sup = c.agent.role === "supervisor";
    const runLevel = c.agent.role === "featureReviewer"; // no package: the question is about the whole feature
    const packageId: string | undefined = sup ? c.params.packageId : runLevel ? undefined : c.wp.id;
    if (packageId && !c.run.packages.some((p) => p.id === packageId)) return reject(c, `unknown package ${packageId}`);
    const same = (q: string) => q.trim().toLowerCase();
    const ds = c.run.decisions ?? [];
    const dup = ds.find((d) => d.state === "open" && d.packageId === packageId && same(d.question) === same(question));
    if (dup) return { ok: true, result: { requestId: dup.id, duplicateOf: dup.id } };
    const id = `D${String(ds.length + 1).padStart(3, "0")}`;
    const d: Decision = {
      id, packageId, raisedBy: { role: c.agent.role, agentId: c.agent.id }, question, context, options: c.params.options ?? [],
      requirementIds: c.params.requirementIds ?? [], taskIds: c.params.taskIds ?? [], state: "open", raisedAt: c.now, waiveRequirements: [], allowOpenTasks: [],
    };
    appendAction(c.ctx.paths, { at: c.now, action: "core.decision_requested", packageId, agentId: c.agent.id, reason: question, details: { decisionId: id, packageId, role: c.agent.role } });
    return {
      ok: true, run: { ...c.run, decisions: [...ds, d] }, result: { requestId: id },
      effects: [
        ...(packageId ? [{ type: "board", packageId, entry: { at: c.now, author: c.agent.role, attempt: c.att?.n, kind: "decision", body: `${id} requested: ${question}\n\n${context}` } } as Effect] : []),
        ...(sup ? [] : [{ type: "wakeSupervisor", reason: `${c.agent.role}${packageId ? ` of ${packageId}` : ""} asks for a decision (${id}): ${question}` } as Effect]),
      ],
    };
  },
  package_status: (c) => ({
    ok: true,
    result: {
      state: c.wp.state, attempt: c.att.n, phase: c.att.phase, reviewCycles: c.att.reviewCycles,
      acceptanceRejections: c.att.acceptanceRejections, agents: c.att.agents, openFindings: c.att.openFindings, changedFiles: changedOf(c),
    },
  }),
};
