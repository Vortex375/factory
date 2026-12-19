// Composition root: wires store, router, tool dispatcher, supervisor lifecycle and the core API into one run.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { startApi, writeBinding } from "./api.ts";
import { startDashboard } from "./dashboard.ts";
import { loadConfig, resolvePrompt } from "./config.ts";
import { relaunch, startIfDue } from "./featureReview.ts";
import { attemptBranch, branchClash, currentBranch, ensureExcluded, refSha, withMergeLock } from "./git.ts";
import type { SessionHost } from "./host.ts";
import { createRouter } from "./router.ts";
import { buildStatusReport, createPoller, createWatchdog } from "./watchdog.ts";
import { ROLE_TOOLS } from "./schemas.ts";
import { appendAction, loadState, readJsonl, runPaths, saveState } from "./store.ts";
import { extractRequirements } from "./spec.ts";
import { createSupervisorLifecycle } from "./supervisor.ts";
import { parseTasks } from "./tasks.ts";
import { createToolDispatcher } from "./tools/index.ts";
import { supervisorHandlers } from "./tools/supervisor.ts";
import type { Config, Role, Run, SupervisorAction } from "./types.ts";

export type StartRunOpts = {
  repoRoot: string;
  featureDir: string;
  overrides?: Parameters<typeof loadConfig>[0]["overrides"];
  host: SessionHost;
  clock?: Parameters<typeof createRouter>[0]["clock"] & Parameters<typeof createPoller>[0]["clock"];
  bindingsDir?: string;
  promptsDir?: string;
};
export type RunHandle = {
  state: { run: Run }; dashboardUrl: string; stop(): Promise<void>; done: Promise<Run>;
  poll(): Promise<void>; // one poller tick now (crash + stuck detection)
  abandon(): Promise<void>; // simulates a core kill: closes servers and timers, leaves agents, state and bindings alone
};

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ENDED = ["finished", "ended_parked", "ended_incomplete"];

/** FR-002: spec.md and tasks.md exist and tasks.md has an open task. Returns the parsed tasks. */
export function validateFeature(repoRoot: string, featureDir: string) {
  const abs = resolve(repoRoot, featureDir);
  if (!existsSync(join(abs, "spec.md"))) throw new Error(`${featureDir}/spec.md not found`);
  if (!existsSync(join(abs, "tasks.md"))) throw new Error(`${featureDir}/tasks.md not found`);
  const tasks = parseTasks(readFileSync(join(abs, "tasks.md"), "utf8"));
  if (!tasks.some((t) => !t.done)) throw new Error(`${featureDir}/tasks.md has no open tasks`);
  return tasks;
}

const EXIT: Record<string, number> = { finished: 0, ended_incomplete: 3, ended_parked: 2 };
const SEVERITY = [1, 2, 3, 0]; // most severe first (research R8)

/** Runs features one after another and returns the exit code. In a list, a feature with no open tasks is
 * skipped (so re-running the same list resumes it); the queue stops after a run that is parked or failed,
 * since later features may build on it. It continues after ended_incomplete. */
export async function runEach(repoRoot: string, featureDirs: string[], runOne: (dir: string) => Promise<Run>, log = console.log): Promise<number> {
  for (const d of featureDirs) for (const f of ["spec.md", "tasks.md"]) if (!existsSync(join(resolve(repoRoot, d), f))) throw new Error(`${d}/${f} not found`);
  let worst = 0;
  for (const [i, d] of featureDirs.entries()) {
    const open = parseTasks(readFileSync(join(resolve(repoRoot, d), "tasks.md"), "utf8")).some((t) => !t.done);
    if (!open && featureDirs.length > 1) { log(`${d}: no open tasks, skipping`); continue; }
    const end = await runOne(d);
    const code = EXIT[end.status] ?? 1;
    worst = SEVERITY.indexOf(code) < SEVERITY.indexOf(worst) ? code : worst;
    if (end.status !== "finished" && end.status !== "ended_incomplete") { // incomplete runs are merged, so later features can build on them
      const rest = featureDirs.slice(i + 1);
      if (rest.length) log(`Stopping the queue: ${end.id} ${end.status}. Not started: ${rest.join(", ")}`);
      break;
    }
  }
  return worst;
}

export async function startRun(o: StartRunOpts): Promise<RunHandle> {
  const { host, bindingsDir } = o;
  const clock = o.clock ?? { now: () => Date.now() };
  const iso = () => new Date(clock.now()).toISOString();
  const repoRoot = resolve(o.repoRoot);
  const featureDir = isAbsolute(o.featureDir) ? relative(repoRoot, o.featureDir) : o.featureDir.replace(/\/+$/, "");
  const abs = resolve(repoRoot, featureDir);
  const runId = basename(abs);
  const paths = runPaths(repoRoot, runId);

  const resume = existsSync(paths.state) && !ENDED.includes(loadState(paths).status);
  const tasks = resume ? [] : validateFeature(repoRoot, featureDir); // a resumed run may have merged every task already
  const clash = branchClash(repoRoot, runId);
  if (clash) throw new Error(`branch '${clash}' exists, so git cannot create the factory's branches (${attemptBranch(runId, "WP01", 1)} …). Rename it, e.g. \`git branch -m ${clash} ${clash}-old\`, then run again.`);
  if (existsSync(paths.pid)) {
    const pid = Number(readFileSync(paths.pid, "utf8"));
    if (pid && alive(pid)) throw new Error(`run ${runId} is already active (core pid ${pid})`);
  }

  let run: Run;
  if (resume) {
    run = loadState(paths);
    await host.ensureGroup(`Factory · ${runId}`); // same id (derived from the name); restores the display name
  } else {
    const requirements = extractRequirements(abs); // a duplicate id fails here, before any host call
    const config: Config = loadConfig({ repoRoot, overrides: o.overrides });
    const baseBranch = currentBranch(repoRoot);
    ensureExcluded(repoRoot);
    const projectId = await host.ensureProject(repoRoot);
    const groupId = await host.ensureGroup(`Factory · ${runId}`);
    run = {
      id: runId, featureDir, repoRoot, baseBranch, baseShaAtStart: refSha(repoRoot, baseBranch), status: "running", config,
      startedAt: iso(), t3: { projectId, groupId, providerInstance: config.t3.providerInstance },
      tasks, packages: [], pendingDeliveries: [], agents: [],
      requirements, outOfScope: [], decisions: [], specHash: createHash("sha256").update(readFileSync(join(abs, "spec.md"))).digest("hex"),
    };
    if (!requirements.length) {
      console.warn(`warning: no requirement identifiers in ${featureDir}/spec.md`);
      appendAction(paths, { at: iso(), action: "core.warning", reason: "spec has no requirement identifiers" });
    }
  }

  const state = { run };
  const router = createRouter({ host, paths, state, clock, bindingsDir });
  const life = createSupervisorLifecycle({ state, router, paths, clock });
  const { dispatch } = createToolDispatcher(
    { state, router: { ...router, applyEffects: life.applyEffects }, paths, clock, repoRoot, mergeLock: withMergeLock, onSupervisorActivity: life.onSupervisorActivity },
    supervisorHandlers,
  );

  let resolveDone!: (r: Run) => void;
  const done = new Promise<Run>((r) => (resolveDone = r));
  const liveAgent = (id: string) => state.run.agents.find((a) => a.id === id && a.state !== "terminated");
  const promptsDir = o.promptsDir ?? state.run.config.promptsDir ?? join(import.meta.dirname, "..", "..", "prompts");

  mkdirSync(paths.dir, { recursive: true });
  const api = await startApi({
    socketPath: paths.sock,
    handlers: {
      me(id) {
        const a = liveAgent(id);
        if (!a) return undefined;
        return {
          role: a.role, packageId: a.packageId, attempt: a.attempt, title: a.title,
          systemPrompt: resolvePrompt(repoRoot, a.role as Role, promptsDir), tools: ROLE_TOOLS[a.role as Role],
        };
      },
      event(id, ev) {
        const a = liveAgent(id);
        if (!a) return false;
        const at = ev.at || iso();
        const next = ev.type === "agent_start" ? "working" : ev.type === "agent_settled" ? "idle" : a.state === "starting" || a.state === "stuck" ? "working" : a.state;
        if (a.role === "supervisor" && ev.type === "agent_start") life.onSupervisorActivity();
        // session_shutdown is an expected end: the poller must not treat the dead thread as a crash
        const ended = ev.type === "session_shutdown" ? { endReason: "session_shutdown" } : {};
        state.run = { ...state.run, agents: state.run.agents.map((x) => (x === a ? { ...x, lastActivityAt: at, state: next, ...ended } : x)) };
        saveState(paths, state.run);
        return true;
      },
      async tool(id, name, params) {
        if (!liveAgent(id)) return undefined;
        const at = iso(); // a tool call is activity and a message from the agent
        state.run = { ...state.run, agents: state.run.agents.map((x) => (x.id === id ? { ...x, lastActivityAt: at, lastMessageAt: at, state: x.state === "stuck" ? "working" : x.state } : x)) };
        try {
          return await dispatch(id, name, (params ?? {}) as Record<string, unknown>);
        } finally {
          if (ENDED.includes(state.run.status)) resolveDone(state.run); // even if the call threw after saving
        }
      },
    },
  });

  const dash = await startDashboard({ paths, port: state.run.config.dashboardPort, getRun: () => state.run });
  const wd = createWatchdog({ state, paths, clock, router, life });
  const poller = createPoller({ state, host, clock, paths, onCrash: wd.onCrash, onTick: wd.check });
  let stopped = false;
  async function close() {
    stopped = true;
    poller.stop();
    life.stopTimer();
    router.stop();
    await api.close();
    await dash.close();
    rmSync(paths.pid, { force: true });
  }
  async function stop() {
    if (stopped) return;
    for (const a of state.run.agents.filter((x) => x.state !== "terminated")) await router.terminate(a.id, "run stopped");
    if (!ENDED.includes(state.run.status)) state.run = { ...state.run, status: "stopped" };
    saveState(paths, state.run);
    await close();
    resolveDone(state.run);
  }
  const handle = { state, dashboardUrl: dash.url, stop, done, poll: poller.tick, abandon: async () => { if (!stopped) await close(); } };

  writeFileSync(paths.pid, String(process.pid));
  if (!resume) {
    saveState(paths, state.run);
    poller.start(); life.startTimer();
    await life.launch();
    return handle;
  }

  // FR-004: re-adopt threads the host reports alive (rewriting their binding), mark the rest terminated.
  const now = iso();
  const kept: string[] = [];
  const lost: string[] = [];
  for (const a of state.run.agents.filter((x) => x.state !== "terminated")) {
    const s = await host.status(a.id);
    if (s.alive) {
      writeBinding(a.id, { socket: paths.sock, runId: runId }, bindingsDir);
      // the downtime was the core's, not the agent's: restart the stuck clock
      // an interrupted run stays "working" so the first poll reports it as crashed
      state.run = { ...state.run, agents: state.run.agents.map((x) => (x.id === a.id ? { ...x, state: s.running || s.interrupted ? "working" : "idle", lastActivityAt: now, lastMessageAt: now } : x)) };
      kept.push(`${a.role} ${a.id}${a.packageId ? ` (${a.packageId})` : ""}${s.interrupted ? " [run interrupted]" : ""}`);
    } else {
      await router.terminate(a.id, "core restart");
      lost.push(`${a.role} ${a.id}${a.packageId ? ` (${a.packageId})` : ""}`);
    }
  }
  state.run = { ...state.run, status: "running" };
  saveState(paths, state.run);
  appendAction(paths, { at: now, action: "core.resume", reason: "core restarted from state.json", details: { adopted: kept, terminated: lost } });
  // A feature review round may be due, or running without a live reviewer (relaunched on a fresh thread).
  const round = startIfDue(state.run, repoRoot, paths, now);
  if (round) { state.run = round.run; saveState(paths, state.run); }
  const reviewEffects = round?.effects ?? relaunch(state.run, repoRoot, paths);
  poller.start(); life.startTimer();
  if (state.run.pendingDeliveries.length) await router.pump();
  await router.applyEffects(reviewEffects);
  const note = `The core restarted and resumed from state.json. Re-adopted: ${kept.join("; ") || "none"}. Terminated (thread gone): ${lost.join("; ") || "none"}. ` +
    "Merged packages stay merged. For a package whose phase holder was lost, call replace_agent on the lost agent's id (it relaunches that role on the same attempt) or restart the package; uncommitted work may remain in its worktree.";
  if (state.run.supervisorAgentId) {
    const report = buildStatusReport(state.run, now, readJsonl<SupervisorAction>(paths.actions));
    await life.wake(note, JSON.stringify(report, null, 2));
  } else await life.launch(note);
  return handle;
}
