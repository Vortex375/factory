// Shared types and the tools every package role has (contracts/factory-tools.md § All package roles).
import { resolve } from "node:path";
import { allowedNext } from "../machine.ts";
import type { Effect, Result } from "../machine.ts";
import type { createRouter } from "../router.ts";
import { readBoard } from "../store.ts";
import type { RunPaths } from "../store.ts";
import type { Agent, Attempt, Run, WorkPackage } from "../types.ts";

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
  package_status: (c) => ({
    ok: true,
    result: {
      state: c.wp.state, attempt: c.att.n, phase: c.att.phase, reviewCycles: c.att.reviewCycles,
      acceptanceRejections: c.att.acceptanceRejections, agents: c.att.agents, openFindings: c.att.openFindings,
    },
  }),
};
