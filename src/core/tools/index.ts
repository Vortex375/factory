// Tool dispatch: the single authority for role/phase/param checks (Principle I). Rejections never change state.
import { randomUUID } from "node:crypto";
import { allowedNext, currentAttempt } from "../machine.ts";
import type { Effect } from "../machine.ts";
import { ROLE_TOOLS, TOOLS } from "../schemas.ts";
import { appendAction, appendMessage, saveState } from "../store.ts";
import { acceptor } from "./acceptor.ts";
import { startIfDue } from "../featureReview.ts";
import { common, worktreeOf } from "./common.ts";
import type { Handler, Rejection, ToolCtx } from "./common.ts";
import { featureReviewer } from "./featureReviewer.ts";
import { implementor } from "./implementor.ts";
import { reviewer } from "./reviewer.ts";

export type { ToolCtx, Handler } from "./common.ts";
export type ToolResult = { ok: true; [k: string]: unknown } | { ok: false; error: string; allowedNext: string[] };

type Prop = { type?: string; enum?: unknown[] };
function validate(name: string, params: Record<string, unknown>): string | undefined {
  const { required = [], properties = {} } = TOOLS[name].parameters as { required?: string[]; properties?: Record<string, Prop> };
  for (const k of required) {
    const v = params[k];
    if (v === undefined || (typeof v === "string" && !v.trim())) return `missing required parameter ${k}`;
  }
  if (Object.keys(properties).length === 0) return; // parameterless: stray keys are ignored
  for (const [k, v] of Object.entries(params)) {
    const p = properties[k];
    if (!p) return `unknown parameter ${k}`;
    if (p.enum && !p.enum.includes(v)) return `${k} must be one of ${p.enum.join("|")}`;
    if (p.type && p.type !== "array" && p.type !== "object" && typeof v !== p.type) return `${k} must be a ${p.type}`;
    if (p.type === "array" && !Array.isArray(v)) return `${k} must be an array`;
  }
}

/** `extra` handlers (supervisor tools, T026) are merged over the built-in ones. */
export function createToolDispatcher(ctx: ToolCtx, extra: Record<string, Handler> = {}) {
  const handlers: Record<string, Handler> = { ...common, ...implementor, ...reviewer, ...acceptor, ...featureReviewer, ...extra };
  const iso = () => new Date(ctx.clock.now()).toISOString();
  // ponytail: calls are serialized (handler + save); effects (host I/O) run after the turn is released.
  let turn: Promise<unknown> = Promise.resolve();

  async function locked(threadId: string, name: string, params: Record<string, unknown>): Promise<{ res: ToolResult; effects: Effect[] }> {
    const run = ctx.state.run;
    const rej = (error: string, wpId = "", role = agent?.role ?? "implementor", effects: Effect[] = []) =>
      ({ res: { ok: false as const, error, allowedNext: allowedNext(run, wpId, role) }, effects });
    const agent = run.agents.find((a) => a.id === threadId && a.state !== "terminated");
    if (!agent) return rej(`unknown or terminated agent ${threadId}`);
    if (agent.role === "supervisor") ctx.onSupervisorActivity?.();
    const wp = run.packages.find((p) => p.id === agent.packageId);
    if (!ROLE_TOOLS[agent.role].includes(name) || !TOOLS[name]) {
      return rej(`${agent.role} cannot call ${name}`, wp?.id);
    }
    const bad = validate(name, params);
    if (bad) return rej(bad, wp?.id);
    const att = wp && currentAttempt(wp);
    const handler = handlers[name];
    if (!handler) return rej(`${name} is not implemented`, wp?.id);
    if (agent.role !== "supervisor" && agent.role !== "featureReviewer" && (!wp || !att)) return rej(`no attempt for ${agent.packageId}`, wp?.id);

    const now = iso();
    let out: Awaited<ReturnType<Handler>>;
    try {
      out = await handler({ ctx, run, agent, wp: wp!, att: att!, params, now, worktree: att ? worktreeOf(ctx.repoRoot, att) : ctx.repoRoot });
    } catch (e) {
      return rej((e as Error).message, wp?.id);
    }
    if (!out.ok) {
      const { effects = [], ...r } = out as Rejection;
      return { res: r, effects };
    }
    let effects = out.effects ?? [];
    if (out.run) {
      ctx.state.run = out.run;
      saveState(ctx.paths, out.run);
    }
    // Every package change ends here, so this is where a due feature review round starts. Checked after every
    // successful call (due() is cheap), so a round whose start failed is retried, e.g. on the Supervisor's next status_report.
    try {
      const round = startIfDue(ctx.state.run, ctx.repoRoot, ctx.paths, now);
      if (round) { ctx.state.run = round.run; saveState(ctx.paths, round.run); effects = [...effects, ...round.effects]; }
    } catch (e) { console.error(`feature review start: ${(e as Error).message}`); }
    appendMessage(ctx.paths, {
      id: randomUUID(), at: now, from: { role: agent.role, agentId: agent.id }, to: { role: "supervisor" },
      packageId: wp?.id, attempt: att?.n, kind: name === "board_post" ? "note" : "event",
      body: `${name} ${JSON.stringify(params)}`, delivery: "delivered",
    });
    if (agent.role === "supervisor") {
      appendAction(ctx.paths, { at: now, action: name, packageId: params.packageId as string | undefined, agentId: agent.id, reason: String(params.reason ?? ""), details: params });
    }
    return { res: { ok: true, ...out.result }, effects };
  }

  async function dispatch(threadId: string, name: string, params: Record<string, unknown> = {}): Promise<ToolResult> {
    const prev = turn;
    let release!: () => void;
    turn = new Promise<void>((r) => (release = r));
    await prev;
    let out;
    try { out = await locked(threadId, name, params); } finally { release(); }
    // The call's state change is already saved: a follow-up effect failing must not turn
    // the answer into a transport error (the agent would retry a call that succeeded).
    try { await ctx.router.applyEffects(out.effects); } catch (e) { console.error(`effects after ${name}: ${(e as Error).message}`); }
    return out.res;
  }

  return { dispatch };
}
