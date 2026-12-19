// Supervisor lifecycle: initial brief and coalesced wake-ups (FR-050/051). The router spawns the supervisor on demand.
import { envSections } from "./config.ts";
import type { createRouter } from "./router.ts";
import type { Effect } from "./machine.ts";
import { appendAction, readJsonl } from "./store.ts";
import type { RunPaths } from "./store.ts";
import { buildStatusReport } from "./watchdog.ts";
import { formatTask } from "./tasks.ts";
import type { Run, SupervisorAction } from "./types.ts";

export function createSupervisorLifecycle(o: {
  state: { run: Run };
  router: ReturnType<typeof createRouter>;
  paths: RunPaths;
  clock: { now(): number; setInterval?: (fn: () => void, ms: number) => unknown; clearInterval?: (id: any) => void };
}) {
  const { state, router } = o;
  let pendingWake = false;
  const send = (kind: "brief" | "event", body: string) => router.deliver({ from: { role: "core" }, toRole: "supervisor", kind, body });

  async function launch(note?: string) {
    const { run } = state;
    const c = run.config;
    const open = run.tasks.filter((t) => !t.done).map(formatTask).join("\n");
    return send("brief", [
      ...(note ? [note] : []),
      `Feature directory: ${run.featureDir}`,
      `Base branch: ${run.baseBranch}`,
      `Limits: ${c.maxParallelPackages} packages in parallel, ${c.maxAttempts} attempts per package, ${c.maxReviewCycles} review cycles, ${c.maxAcceptanceRejections} acceptance rejections.`,
      ...envSections(run.repoRoot, c),
      `## Open tasks\n${open}`,
      run.packages.length
        ? "Packages are already planned: call status_report, then continue the loop."
        : "Call plan_packages first (every open task in exactly one package), then start_attempt for each ready package up to the parallel limit.",
    ].join("\n\n"));
  }

  /** At most one pending wake: further wakes are dropped until the supervisor acts (status_report covers what was missed). */
  async function wake(reason: string, details?: string) {
    if (pendingWake) return;
    pendingWake = true;
    const m = await send("event", details ? `${reason}\n${details}` : reason);
    if (m.delivery === "rejected") pendingWake = false;
    return m;
  }

  /** FR-060: terminate a stuck/crashed supervisor and launch one successor with a state summary (exactly one at a time). */
  let replacing = false;
  async function replaceSupervisor(reason: string) {
    const old = state.run.supervisorAgentId;
    if (!old || replacing) return;
    replacing = true;
    try {
      const at = new Date(o.clock.now()).toISOString();
      appendAction(o.paths, { at, action: "core.replace_supervisor", agentId: old, reason: `Supervisor ${reason}` });
      pendingWake = false;
      const m = await router.replace(old, `replaced by core: ${reason}`, () => launch(
        `The previous Supervisor was ${reason} and has been replaced; you are its successor. State summary:\n` +
        JSON.stringify(buildStatusReport(state.run, at, readJsonl<SupervisorAction>(o.paths.actions)), null, 2)));
      if (m.delivery !== "rejected") pendingWake = true; // the successor must act, or it is replaced in turn
    } finally { replacing = false; }
  }

  const setI = o.clock.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms).unref());
  const clearI = o.clock.clearInterval ?? ((id: any) => globalThis.clearInterval(id));
  let timer: unknown;

  /** Periodic status report as a coalesced wake (skipped while a wake is pending). */
  async function tick() {
    if (pendingWake || state.run.status !== "running") return;
    const at = new Date(o.clock.now()).toISOString();
    const report = buildStatusReport(state.run, at, readJsonl<SupervisorAction>(o.paths.actions));
    appendAction(o.paths, { at, action: "core.status_report", reason: "periodic status report" });
    return wake("Periodic status report", JSON.stringify(report, null, 2));
  }

  return {
    launch,
    tick,
    startTimer() { timer ??= setI(() => { tick().catch(() => {}); }, state.run.config.supervisorIntervalMinutes * 60000); },
    stopTimer() { if (timer !== undefined) clearI(timer); timer = undefined; },
    wake,
    replaceSupervisor,
    /** Call on the supervisor's factory tool calls and on its agent_start events. */
    onSupervisorActivity: () => { pendingWake = false; },
    get pendingWake() { return pendingWake; },
    /** Use as the dispatcher's router.applyEffects so machine wake effects are coalesced. */
    applyEffects: (effects: Effect[]) => router.applyEffects(effects, (reason) => wake(reason)),
  };
}
