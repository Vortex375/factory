// Temp repo with 3 open tasks, no packages yet, and a live supervisor wired to the supervisor tools.
import { join } from "node:path";
import { ensureExcluded, withMergeLock } from "../../src/core/git.ts";
import { createRouter } from "../../src/core/router.ts";
import { runPaths } from "../../src/core/store.ts";
import { createSupervisorLifecycle } from "../../src/core/supervisor.ts";
import { createToolDispatcher } from "../../src/core/tools/index.ts";
import { supervisorHandlers } from "../../src/core/tools/supervisor.ts";
import type { Run } from "../../src/core/types.ts";
import { createFakeClock } from "./clock.ts";
import { FakeHost } from "./fake-host.ts";
import { commitFiles, createTempRepo } from "./git.ts";

export async function setupSupervisor(o: { maxParallelPackages?: number; maxAttempts?: number } = {}) {
  const repo = createTempRepo();
  commitFiles(repo, { "specs/f/tasks.md": "## Phase 1: A\n\n- [ ] T001 one\n- [ ] T002 [P] two\n- [ ] T003 [US1] three\n" }, "base");
  ensureExcluded(repo);
  const paths = runPaths(repo, "r");
  const run: Run = {
    id: "r", featureDir: "specs/f", repoRoot: repo, baseBranch: "main", baseShaAtStart: "s", status: "running",
    config: { defaultModel: "m", maxParallelPackages: o.maxParallelPackages ?? 3, supervisorIntervalMinutes: 5, stuckThresholdMinutes: 10,
      maxReviewCycles: 3, maxAcceptanceRejections: 3, maxAttempts: o.maxAttempts ?? 3, maxFeatureReviewRounds: 2, dashboardPort: 1,
      t3: { providerInstance: "p", endpoint: "e", tokenFile: "t" } },
    startedAt: "x", t3: { projectId: "P", groupId: "G", providerInstance: "p" }, pendingDeliveries: [], agents: [], packages: [],
    tasks: [["T001", false, ""], ["T002", true, ""], ["T003", false, "US1"]].map(([id, parallel, story]) =>
      ({ id: id as string, done: false, parallel: parallel as boolean, phase: "Phase 1: A", text: id as string, ...(story ? { story: story as string } : {}) })),
  };
  const host = new FakeHost();
  const state = { run };
  const clock = createFakeClock(0);
  const router = createRouter({ host, paths, state, clock, bindingsDir: join(repo, ".factory", "bindings") });
  const life = createSupervisorLifecycle({ state, router, paths, clock });
  const { dispatch } = createToolDispatcher(
    { state, router: { ...router, applyEffects: life.applyEffects }, paths, clock, repoRoot: repo, mergeLock: withMergeLock, onSupervisorActivity: life.onSupervisorActivity },
    supervisorHandlers,
  );
  await life.launch();
  const sup = state.run.supervisorAgentId!;
  const call = (name: string, params: Record<string, unknown> = {}) => dispatch(sup, name, { reason: "test", ...params });
  const plan = (packages: unknown[]) => call("plan_packages", { packages });
  const wp = (id: string, taskIds: string[], dependsOn: string[] = []) =>
    ({ id, title: `T ${id}`, brief: `brief ${id}`, taskIds, dependsOn, groupingReason: "r" });
  return { repo, paths, router, state, host, clock, life, call, plan, wp, sup, dispatch };
}
