// A real temp git repo + one in-progress package (WP01, attempt 1) wired to FakeHost, router and the tool dispatcher.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addWorktree, attemptBranch, ensureExcluded, withMergeLock, worktreePath } from "../../src/core/git.ts";
import { createRouter } from "../../src/core/router.ts";
import { createBoard, readBoard, readJsonl, runPaths } from "../../src/core/store.ts";
import { createToolDispatcher } from "../../src/core/tools/index.ts";
import type { Message, Role, Run } from "../../src/core/types.ts";
import { createFakeClock } from "./clock.ts";
import { FakeHost } from "./fake-host.ts";
import { allDone } from "./ledger.ts";
import { commitFiles, createTempRepo } from "./git.ts";

export async function setupRun(o: { maxReviewCycles?: number } = {}) {
  const repo = createTempRepo();
  commitFiles(repo, { "specs/f/tasks.md": "## Phase 1: A\n\n- [ ] T001 one\n- [ ] T002 two\n- [ ] T003 three\n", "a.txt": "a\n" }, "base");
  ensureExcluded(repo);
  const paths = runPaths(repo, "r");
  const branch = attemptBranch("r", "WP01", 1);
  const wt = join(repo, worktreePath("r", "WP01", 1));
  addWorktree(repo, wt, branch, "main");
  const run: Run = {
    id: "r", featureDir: "specs/f", repoRoot: repo, baseBranch: "main", baseShaAtStart: "s", status: "running",
    config: { defaultModel: "m", maxParallelPackages: 3, supervisorIntervalMinutes: 5, stuckThresholdMinutes: 10,
      maxReviewCycles: o.maxReviewCycles ?? 3, maxAcceptanceRejections: 3, maxAttempts: 3, maxFeatureReviewRounds: 2, dashboardPort: 0,
      t3: { providerInstance: "p", endpoint: "e", tokenFile: "t" } },
    startedAt: "x", t3: { projectId: "P", groupId: "G", providerInstance: "p" }, pendingDeliveries: [], agents: [],
    tasks: ["T001", "T002", "T003"].map((id) => ({ id, done: false, parallel: false, phase: "Phase 1: A", text: id })),
    packages: [{ id: "WP01", title: "Login", brief: "do it", amendments: [], taskIds: ["T001", "T002", "T003"], dependsOn: [], groupingReason: "",
      state: "in_progress",
      attempts: [{ n: 1, mode: "fresh", worktreePath: wt, branch, baseShaAtStart: "s", phase: "implementing", reviewCycles: 0,
        acceptanceRejections: 0, openFindings: [], outcome: "active", agents: {} }] }],
  };
  createBoard(paths, "WP01", "Login", "do it");
  const host = new FakeHost();
  const state = { run };
  const clock = createFakeClock(0);
  const router = createRouter({ host, paths, state, clock, bindingsDir: join(repo, ".factory", "bindings") });
  const { dispatch } = createToolDispatcher({ state, router, paths, clock, repoRoot: repo, mergeLock: withMergeLock });
  await router.deliver({ from: { role: "core" }, toRole: "implementor", packageId: "WP01", kind: "brief", body: "go" });

  const att = () => state.run.packages[0].attempts[0];
  const idOf = (role: Role) => state.run.agents.find((a) => a.role === role && a.state !== "terminated")!.id;
  /** Call a tool as the live agent of `role`. */
  const call = (role: Role, name: string, params: Record<string, unknown> = {}) => dispatch(idOf(role), name, params);
  const commit = (files: Record<string, string>) => commitFiles(wt, files, "work");
  /** implementing -> reviewing -> accepting (review approved at the current HEAD). */
  async function toAccepting() {
    commit({ "b.txt": "b\n" });
    await call("implementor", "handoff_to_review", { summary: "done" });
    await call("reviewer", "review_verdict", { verdict: "approve", summary: "ok" });
  }
  const complete = () => call("acceptor", "complete_package", { summary: "ok", evidence: "ran npm test: pass", uiTesting: "not_applicable", notApplicableReason: "library", tasks: allDone(state.run, "WP01") });
  const msgs = () => readJsonl<Message>(paths.messages);
  return { dispatch, router, repo, wt, host, ledger: paths.ledger, state, att, call, idOf, commit, toAccepting, complete, msgs, board: () => readBoard(paths, "WP01"), write: (f: string, c: string) => { mkdirSync(join(repo, f, ".."), { recursive: true }); writeFileSync(join(repo, f), c); } };
}
