// Message router: resolves/spawns the agent for a role, delivers, and logs every message (contracts/session-host.md).
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { deleteBinding, writeBinding } from "./api.ts";
import { modelFor } from "./config.ts";
import { HostUnavailable } from "./host.ts";
import type { SessionHost } from "./host.ts";
import { currentAttempt, registerAgent, terminateAgent } from "./machine.ts";
import type { Effect } from "./machine.ts";
import { titleFor } from "./titles.ts";
import { appendAction, appendBoardEntry, appendMessage, saveState } from "./store.ts";
import type { RunPaths } from "./store.ts";
import type { Agent, Delivery, Message, MessageKind, Role, Run } from "./types.ts";

export type DeliverInput = {
  from: Message["from"];
  toRole: Role;
  packageId?: string; // absent for the Supervisor and the feature reviewer (which serves the running round)
  attempt?: number; // default: the package's current attempt
  kind: MessageKind;
  body: string;
};

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function createRouter(o: {
  host: SessionHost;
  paths: RunPaths;
  state: { run: Run }; // holder; the router replaces `state.run` and persists it
  clock: { now(): number; setTimeout?: (fn: () => void, ms: number) => unknown; clearTimeout?: (id: any) => void };
  bindingsDir?: string;
}) {
  const { host, paths, state, clock } = o;
  const iso = () => new Date(clock.now()).toISOString();
  const save = (run: Run) => { state.run = run; saveState(paths, run); };
  const log = (action: string, reason: string) => appendAction(paths, { at: iso(), action, reason });
  const setT = clock.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms).unref());
  const clearT = clock.clearTimeout ?? ((id: any) => globalThis.clearTimeout(id));
  let timer: unknown; // pending host-retry timer
  let delay = 1000; // exponential backoff, capped at 60 s (research R7)
  let flushing = false;

  async function deliver(d: DeliverInput): Promise<Message> {
    const run = state.run;
    const wp = d.packageId ? run.packages.find((p) => p.id === d.packageId) : undefined;
    const att = wp ? (d.attempt ? wp.attempts.find((a) => a.n === d.attempt) : currentAttempt(wp)) : undefined;
    const msg: Message = {
      id: randomUUID(), at: iso(), from: d.from, to: { role: d.toRole }, packageId: d.packageId, attempt: att?.n,
      kind: d.kind, body: d.body, delivery: "delivered",
    };
    const finish = (delivery: Delivery, rejectReason?: string) => {
      msg.delivery = delivery;
      if (rejectReason) msg.rejectReason = rejectReason;
      if (delivery === "queued_host") {
        const pause = !flushing && state.run.status === "running";
        save({ ...state.run, pendingDeliveries: [...state.run.pendingDeliveries, msg], ...(pause ? { status: "paused_host" as const } : {}) });
        if (pause) log("core.host_unavailable", "session host unavailable: deliveries are queued and retried with backoff");
        if (!flushing && timer === undefined) timer = setT(() => { pump(); }, delay);
      }
      appendMessage(paths, msg);
      return msg;
    };

    const isSup = d.toRole === "supervisor";
    const fr = d.toRole === "featureReviewer" ? run.featureReviews?.findLast((r) => r.state === "running") : undefined;
    if (d.toRole === "featureReviewer" && !fr) return finish("rejected", "no running feature review round");
    if (!isSup && !fr && (!wp || !att || att.outcome !== "active")) return finish("rejected", `no active attempt for ${d.packageId ?? "(no package)"}`);
    const curId = isSup ? run.supervisorAgentId : fr ? fr.agentId : att!.agents[d.toRole as "implementor"];
    const cur = curId ? run.agents.find((a) => a.id === curId) : undefined;
    if (curId && (!cur || cur.state === "terminated")) return finish("rejected", `agent ${curId} is terminated`);

    if (!flushing && run.pendingDeliveries.length) return finish("queued_host"); // keep order behind queued messages

    let text = d.body;
    let spawned = false;
    try {
      let id = cur?.id;
      if (!cur) {
        const title = titleFor(d.toRole, wp?.id, fr?.round ?? att?.n);
        const { threadId, link } = await host.launch({
          projectId: run.t3.projectId, groupId: run.t3.groupId, title, model: modelFor(run.config, d.toRole),
          worktreePath: fr ? resolve(run.repoRoot, fr.worktreePath) : att?.worktreePath ?? (isSup ? run.repoRoot : undefined),
        });
        const now = iso();
        const agent: Agent = {
          id: threadId, role: d.toRole, packageId: wp?.id, attempt: att?.n, ...(fr ? { round: fr.round } : {}), title, model: modelFor(run.config, d.toRole), link,
          state: "starting", lastActivityAt: now, lastMessageAt: now, startedAt: now,
        };
        // The launch took a while and other calls may have saved meanwhile (parallel start_attempts):
        // register against the current state, never the copy read before the launch.
        const fresh = state.run;
        const live = isSup || (fr ? fresh.featureReviews?.some((r) => r.round === fr.round && r.state === "running") : fresh.packages.find((p) => p.id === wp!.id)?.attempts.find((a) => a.n === att!.n)?.outcome === "active");
        const r = live ? registerAgent(fresh, fresh.agents, agent) : { ok: false as const, error: fr ? `feature review round ${fr.round} ended while its reviewer was launching` : `attempt ${att!.n} of ${wp!.id} ended while its ${d.toRole} was launching` };
        if (!r.ok) {
          await host.terminate(threadId).catch(() => {}); // never leave a thread running that the core does not know
          return finish("rejected", r.error);
        }
        save({ ...r.run, agents: r.agents });
        writeBinding(threadId, { socket: paths.sock, runId: run.id }, o.bindingsDir);
        id = threadId;
        spawned = true;
        text = `You are the ${fr ? `Feature Reviewer for round ${fr.round}` : cap(d.toRole)}${wp ? ` for ${wp.id} (${wp.title})` : ""}. Use your factory tools to do your work and report.\n\n${d.body}`;
      }
      msg.to.agentId = id;
      await host.send(id!, text);
      const now = iso();
      save({ ...state.run, agents: state.run.agents.map((a) => (a.id === id ? { ...a, lastMessageAt: now } : a)) });
      return finish(spawned ? "spawned" : "delivered");
    } catch (e) {
      if (e instanceof HostUnavailable) return finish("queued_host");
      throw e;
    }
  }

  /** Re-deliver queued messages in order; stops (re-queueing the rest) at the first one the host refuses. */
  async function flush(): Promise<boolean> {
    flushing = true;
    const pending = state.run.pendingDeliveries;
    save({ ...state.run, pendingDeliveries: [] });
    let i = 0;
    let down = false;
    try {
      for (; i < pending.length; i++) {
        const m = pending[i];
        const r = await deliver({ from: m.from, toRole: m.to.role, packageId: m.packageId, attempt: m.attempt, kind: m.kind, body: m.body });
        if (r.delivery === "queued_host") { down = true; i++; break; } // deliver re-queued it itself
      }
      return !down;
    } finally {
      if (i < pending.length) save({ ...state.run, pendingDeliveries: [...state.run.pendingDeliveries, ...pending.slice(i)] });
      flushing = false;
    }
  }

  /** Retry the queue now; on failure back off and try again. Restores `running` once empty. */
  async function pump(): Promise<void> {
    timer = undefined;
    let ok = false;
    try { ok = await flush(); } catch { /* retry */ }
    if (ok) {
      delay = 1000;
      if (state.run.status === "paused_host") { save({ ...state.run, status: "running" }); log("core.host_restored", "pending deliveries flushed"); }
    } else {
      delay = Math.min(delay * 2, 60000);
      timer = setT(() => { pump(); }, delay);
    }
  }

  async function terminate(id: string, reason: string): Promise<void> {
    if (state.run.agents.find((a) => a.id === id)?.state === "terminated") return;
    // Record first: T3 takes seconds to stop the thread, and a status poll in between must not see a crash.
    const r = terminateAgent(state.run, state.run.agents, id, reason, iso());
    if (r.ok) save({ ...r.run, agents: r.agents });
    deleteBinding(id, o.bindingsDir);
    try { await host.terminate(id); } catch (x) { if (!(x instanceof HostUnavailable)) throw x; }
  }

  /** Terminate `id`, then `send` its successor; records `replacedBy` when the successor exists. */
  async function replace(id: string, reason: string, send: () => Promise<Message>): Promise<Message> {
    await terminate(id, reason);
    const m = await send();
    if (m.to.agentId) save({ ...state.run, agents: state.run.agents.map((a) => (a.id === id ? { ...a, replacedBy: m.to.agentId } : a)) });
    return m;
  }

  /** `onWake` replaces direct supervisor wake delivery (the lifecycle coalesces wakes). */
  async function applyEffects(effects: Effect[], onWake?: (reason: string) => Promise<unknown> | void): Promise<void> {
    for (const e of effects) {
      if (e.type === "route") await deliver({ from: { role: "core" }, toRole: e.toRole, packageId: e.packageId, kind: e.kind, body: e.body });
      else if (e.type === "board") appendBoardEntry(paths, e.packageId, e.entry);
      else if (e.type === "wakeSupervisor") await (onWake ? onWake(e.reason) : deliver({ from: { role: "core" }, toRole: "supervisor", kind: "event", body: e.reason }));
      else {
        for (const id of e.agentIds) await terminate(id, "terminated by core");
      }
    }
  }

  return {
    deliver, applyEffects, terminate, replace, pump, host,
    stop() { if (timer !== undefined) clearT(timer); timer = undefined; },
  };
}
