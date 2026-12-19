// Status poll loop (research R6). US4 extends it via `onCrash`.
import { HostUnavailable } from "./host.ts";
import type { SessionHost, ThreadStatus } from "./host.ts";
import { running, unresolved, due } from "./featureReview.ts";
import { currentAttempt, phaseHolderRole } from "./machine.ts";
import { freeCapacity, readyPackages } from "./scheduler.ts";
import { appendAction, saveState } from "./store.ts";
import type { RunPaths } from "./store.ts";
import type { Agent, Run, SupervisorAction } from "./types.ts";

/** Status report (FR-050). `actions` is actions.jsonl: a log_decision since the last report explains unused capacity. */
export function buildStatusReport(run: Run, now: string, actions: SupervisorAction[] = []) {
  const t = Date.parse(now);
  const ready = readyPackages(run);
  const freeCap = freeCapacity(run);
  const last = actions.filter((a) => a.action === "status_report" || a.action === "core.status_report").map((a) => a.at).sort().at(-1) ?? "";
  const decided = actions.some((a) => a.action === "log_decision" && a.at > last);
  return {
    agents: run.agents.filter((a) => a.state !== "terminated").map((a) => ({
      id: a.id, role: a.role, packageId: a.packageId, attempt: a.attempt, state: a.state,
      minutesSinceActivity: Math.floor((t - Date.parse(a.lastActivityAt)) / 60000),
    })),
    packages: run.packages.map((p) => ({ id: p.id, title: p.title, state: p.state, phase: currentAttempt(p)?.phase })),
    featureReview: { round: run.featureReviews?.at(-1)?.round, state: run.featureReviews?.at(-1)?.state, due: due(run), unresolved: unresolved(run).map((f) => f.id) },
    verificationGaps: (run.verification ?? []).filter((e) => e.gaps.length).map((e) => ({ requirementId: e.requirementId, gaps: e.gaps, decided: !!e.gapDecisionId })),
    ready,
    freeCapacity: freeCap,
    openDecisions: (run.decisions ?? []).filter((d) => d.state === "open").map((d) => ({
      id: d.id, packageId: d.packageId, question: d.question, ageMinutes: Math.floor((t - Date.parse(d.raisedAt)) / 60000),
    })),
    anomalies: [
      ...(run.status === "paused_host" ? [`session host unavailable: ${run.pendingDeliveries.length} delivery(ies) queued; the core retries automatically.`] : []),
      ...run.agents.filter((a) => a.state === "stuck" || a.state === "crashed").map((a) =>
        `${a.role} ${a.id}${a.packageId ? ` (${a.packageId})` : ""} is ${a.state}: read_transcript, then nudge_agent or replace_agent.`),
      ...(ready.length && freeCap && !decided
        ? [`unused capacity: ${freeCap} free slot(s), ready: ${ready.join(", ")}. start_attempt them or log_decision why not.`] : []),
    ],
  };
}

export type PollerOpts = {
  state: { run: Run };
  host: SessionHost;
  clock: { now(): number; setInterval?: (fn: () => void, ms: number) => unknown; clearInterval?: (id: any) => void };
  paths?: RunPaths; // when given, title re-applications are logged as `core.rename`
  intervalMs?: number;
  onCrash?: (agent: Agent, status: ThreadStatus) => void | Promise<void>;
  onTick?: () => void | Promise<void>; // after each full poll (stuck detection)
};

export function createPoller(o: PollerOpts) {
  const { state, host, clock } = o;
  const setI = clock.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms).unref());
  const clearI = clock.clearInterval ?? ((id: any) => globalThis.clearInterval(id));
  let timer: unknown;
  let busy = false;

  async function tick(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      for (const a of state.run.agents.filter((x) => x.state !== "terminated")) {
        try {
          const s = await host.status(a.id);
          // Dead thread, or a run that ended without agent_settled while the core thinks it works.
          if (!s.alive || (s.interrupted && a.state === "working")) { await o.onCrash?.(a, s); continue; }
          if (s.title !== a.title) {
            await host.rename(a.id, a.title);
            if (o.paths) appendAction(o.paths, { at: new Date(clock.now()).toISOString(), action: "core.rename", agentId: a.id, reason: "title drifted", details: { from: s.title, to: a.title } });
          }
        } catch (e) {
          if (e instanceof HostUnavailable) return; // T3 down: try again next tick
          throw e;
        }
      }
      await o.onTick?.();
    } finally { busy = false; }
  }

  return {
    tick,
    start() { timer ??= setI(() => { tick().catch(() => {}); }, o.intervalMs ?? 30000); },
    stop() { if (timer !== undefined) clearI(timer); timer = undefined; },
  };
}

type WatchdogOpts = {
  state: { run: Run };
  paths: RunPaths;
  clock: { now(): number };
  router: { terminate(id: string, reason: string): Promise<void> };
  life: { pendingWake: boolean; wake(reason: string, details?: string): Promise<unknown>; replaceSupervisor(reason: string): Promise<unknown> };
};

/** Stuck and crash detection (FR-051/052/060). `check` runs after each poll; `onCrash` is the poller's callback. */
export function createWatchdog(o: WatchdogOpts) {
  const { state, paths, life } = o;
  const iso = () => new Date(o.clock.now()).toISOString();
  const mark = (id: string, s: Agent["state"], endReason?: string) => {
    state.run = { ...state.run, agents: state.run.agents.map((a) => (a.id === id ? { ...a, state: s, ...(endReason ? { endReason } : {}) } : a)) };
    saveState(paths, state.run);
  };

  async function check() {
    const run = state.run;
    if (run.status !== "running") return; // host down or run ended: silence is not evidence
    const limit = run.config.stuckThresholdMinutes * 60000;
    const quiet = (a: Agent) => o.clock.now() - Math.max(Date.parse(a.lastActivityAt), Date.parse(a.lastMessageAt)) > limit;
    const ok = (a?: Agent): a is Agent => !!a && (a.state === "working" || a.state === "idle" || a.state === "starting") && quiet(a);
    const holders = run.packages.flatMap((p) => {
      const at = currentAttempt(p);
      const role = at && p.state === "in_progress" && at.outcome === "active" ? phaseHolderRole(at.phase) : undefined;
      return role ? [at!.agents[role as "implementor"]] : [];
    });
    const fr = running(run)?.agentId; // the feature reviewer holds the run's current phase
    const stuck = [...holders, fr].map((id) => run.agents.find((a) => a.id === id)).filter(ok);
    for (const a of stuck) {
      mark(a.id, "stuck");
      appendAction(paths, { at: iso(), action: "core.stuck", packageId: a.packageId, agentId: a.id, reason: `no activity for over ${run.config.stuckThresholdMinutes} min while holding the phase` });
    }
    if (stuck.length) await life.wake(`Stuck agent(s): ${stuck.map((a) => `${a.role} ${a.id} (${a.packageId ?? "feature review"})`).join(", ")}`, "Use read_transcript, then nudge_agent or replace_agent.");
    const sup = run.agents.find((a) => a.id === run.supervisorAgentId);
    if (life.pendingWake && ok(sup)) await life.replaceSupervisor("stuck: no activity after a wake");
  }

  async function onCrash(a: Agent, s: ThreadStatus) {
    const cur = state.run.agents.find((x) => x.id === a.id);
    if (!cur || cur.state === "terminated" || cur.state === "crashed") return; // already handled
    if (cur.endReason === "session_shutdown") return o.router.terminate(a.id, "session ended"); // expected shutdown, not a crash
    mark(a.id, "crashed", `crashed${s.error ? `: ${s.error}` : ""}`);
    appendAction(paths, { at: iso(), action: "core.crashed", packageId: a.packageId, agentId: a.id, reason: s.error ?? "thread not alive without session_shutdown" });
    if (a.role === "supervisor") await life.replaceSupervisor("crashed");
    else await life.wake(`Agent crashed: ${a.role} ${a.id} (${a.packageId ?? "feature review"}). ${s.error ?? ""}`, s.interrupted ? "Use read_transcript, then nudge_agent to resume it or replace_agent." : "Use read_transcript, then replace_agent.");
  }

  return { check, onCrash };
}
