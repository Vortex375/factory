import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonl } from "../../src/core/store.ts";
import { commitFiles, git } from "../helpers/git.ts";
import { allDone } from "../helpers/ledger.ts";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";

const all = (s: Awaited<ReturnType<typeof setupSupervisor>>) => s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002", "T003"], ["WP01"])]);

test("plan_packages validation errors", async () => {
  const s = await setupSupervisor();
  const err = async (pkgs: unknown[]) => ((await s.plan(pkgs)) as any).error as string;
  assert.match(await err([s.wp("WP01", ["T001", "T002"])]), /not in any package: T003/);
  assert.match(await err([s.wp("WP01", ["T001", "T002", "T003"]), s.wp("WP02", ["T001"])]), /T001 appears in both WP01 and WP02/);
  assert.match(await err([s.wp("WP01", ["T001", "T002", "T003", "T009"])]), /T009 is not an open task/);
  assert.match(await err([s.wp("WP01", ["T001", "T002", "T003"], ["WP07"])]), /unknown dependency WP07/);
  assert.match(await err([s.wp("WP01", ["T001"], ["WP02"]), s.wp("WP02", ["T002", "T003"], ["WP01"])]), /cycle/);
  assert.match(await err([{ ...s.wp("X1", ["T001", "T002", "T003"]) }]), /id must look like WP01/);
  assert.match(await err([{ ...s.wp("WP01", ["T001", "T002", "T003"]), brief: " " }]), /brief is required/);
  assert.deepEqual(s.state.run.packages, []);
});

test("plan_packages creates packages, boards, sets Task.packageId; re-plan only planned", async () => {
  const s = await setupSupervisor();
  assert.equal(((await all(s)) as any).ok, true);
  assert.deepEqual(s.state.run.tasks.map((t) => t.packageId), ["WP01", "WP02", "WP02"]);
  assert.ok(existsSync(s.paths.board("WP02")));
  // re-plan the planned packages differently
  assert.equal(((await s.plan([s.wp("WP01", ["T001", "T002", "T003"])])) as any).ok, true);
  assert.equal(s.state.run.packages.length, 1);
  // once started, WP01 is kept and the others must cover the rest
  await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const r: any = await s.plan([s.wp("WP01", ["T001"])]);
  assert.match(r.error, /duplicate or already started id/);
});

test("start_attempt launches a new implementor with the brief; capacity and readiness enforced", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 1 });
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"], ["WP01"]), s.wp("WP03", ["T003"])]);
  const bad: any = await s.call("start_attempt", { packageId: "WP02", mode: "fresh" });
  assert.match(bad.error, /not ready/);
  const r: any = await s.call("start_attempt", { packageId: "WP01", mode: "fresh", guidance: "be careful" });
  assert.equal(r.ok, true);
  const wp = s.state.run.packages[0];
  assert.equal(wp.state, "in_progress");
  assert.equal(wp.attempts[0].guidance, "be careful");
  assert.equal(wp.attempts[0].baseShaAtStart, git(s.repo, "rev-parse", "main"));
  assert.ok(existsSync(wp.attempts[0].worktreePath));
  const impl = s.state.run.agents.find((a) => a.role === "implementor")!;
  assert.equal(impl.title, "WP01 - Implementor");
  const text = s.host.threads.get(impl.id)!.messages[0];
  for (const want of ["WP01: T WP01", "brief WP01", "Base branch: main", wp.attempts[0].worktreePath, "- T001 T001", "be careful"]) assert.ok(text.includes(want), want);
  assert.match((await import("node:fs")).readFileSync(s.paths.board("WP01"), "utf8"), /Supervisor · attempt 1 · guidance\nbe careful/);
  assert.match(((await s.call("start_attempt", { packageId: "WP03", mode: "fresh" })) as any).error, /capacity reached/);
  assert.match(((await s.call("start_attempt", { packageId: "WP01", mode: "continue" })) as any).error, /not ready/);
});

test("verify_package reports gaps; cleanup keeps unmerged branch; finish_run precondition", async () => {
  const s = await setupSupervisor();
  await s.plan([s.wp("WP01", ["T001", "T002", "T003"])]);
  await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const v: any = await s.call("verify_package", { packageId: "WP01" });
  assert.equal(v.pass, false);
  assert.ok(v.gaps.length >= 3);
  assert.match(((await s.call("cleanup_package", { packageId: "WP01" })) as any).error, /in progress/);
  assert.match(((await s.call("finish_run", { report: "r" })) as any).error, /can still move/);

  // fail the attempt, park, clean up: branch is kept
  const wp = s.state.run.packages[0];
  const att = wp.attempts[0];
  s.state.run = { ...s.state.run, packages: [{ ...wp, state: "parked", attempts: [{ ...att, outcome: "failed" }] }] };
  const c: any = await s.call("cleanup_package", { packageId: "WP01" });
  assert.equal(c.branchKept, true);
  assert.deepEqual(c.deletedBranches, []);
  assert.ok(!existsSync(att.worktreePath));
  assert.match(git(s.repo, "branch", "--list", att.branch), /WP01-a1/);
  assert.deepEqual(c.terminated, (c.terminated as string[]).filter((id) => s.state.run.agents.find((a) => a.id === id)));
  assert.ok(s.state.run.agents.filter((a) => a.packageId === "WP01").every((a) => a.state === "terminated"));

  const f: any = await s.call("finish_run", { report: "# done" });
  assert.equal(f.ok, true);
  assert.equal(s.state.run.status, "ended_parked");
  assert.equal(s.state.run.reportPath, s.paths.report);
  assert.ok(existsSync(s.paths.report));
});

test("verify_package passes after a merge through the real tools", async () => {
  const { setupRun } = await import("../helpers/run-setup.ts");
  const s = await setupRun();
  await s.toAccepting();
  assert.equal(((await s.complete()) as any).ok, true);
  const { supervisorHandlers } = await import("../../src/core/tools/supervisor.ts");
  const out: any = await supervisorHandlers.verify_package({
    ctx: { repoRoot: s.repo, paths: (await import("../../src/core/store.ts")).runPaths(s.repo, "r") } as any,
    run: s.state.run, params: { packageId: "WP01" }, now: "", agent: null as any, wp: null as any, att: null as any, worktree: "",
  });
  assert.deepEqual(out.result, { pass: true, gaps: [] });
});

test("log_decision writes a board entry; status_report lists ready and capacity", async () => {
  const s = await setupSupervisor();
  await all(s);
  await s.call("log_decision", { packageId: "WP01", text: "waiting" });
  assert.match((await import("node:fs")).readFileSync(s.paths.board("WP01"), "utf8"), /Supervisor · decision\nwaiting/);
  const r: any = await s.call("status_report");
  assert.deepEqual(r.ready, ["WP01"]);
  assert.equal(r.freeCapacity, 3);
  assert.equal(r.agents[0].role, "supervisor");
});

test("plan_packages with requirements: unassigned, unknown, out of scope without reason; two packages may share one", async () => {
  const s = await setupSupervisor();
  s.state.run.requirements = [
    { id: "FR-001", kind: "functional", text: "The greeter says hello" },
    { id: "FR-002", kind: "functional", text: "The greeter says goodbye" },
    { id: "contracts/cli.md", kind: "contract", text: "CLI contract" },
  ];
  const w = (id: string, tasks: string[], reqs: string[] | undefined, deps: string[] = []) => ({ ...s.wp(id, tasks, deps), requirementIds: reqs });
  const err = async (pkgs: unknown[], outOfScope?: unknown) => (((await s.call("plan_packages", { packages: pkgs, ...(outOfScope ? { outOfScope } : {}) })) as any).error ?? "") as string;
  const rest = [w("WP02", ["T002", "T003"], ["FR-002"])];
  assert.match(await err([w("WP01", ["T001"], ["FR-001"]), ...rest]), /unassigned requirements: contracts\/cli\.md/);
  assert.match(await err([w("WP01", ["T001"], ["FR-001", "FR-999"]), ...rest]), /unknown requirement FR-999/);
  assert.match(await err([w("WP01", ["T001"], undefined), ...rest]), /requirementIds/);
  assert.match(await err([w("WP01", ["T001"], ["FR-001"]), ...rest], [{ id: "contracts/cli.md", reason: " " }]), /out of scope.*contracts\/cli\.md.*reason/);
  assert.match(await err([w("WP01", ["T001"], ["FR-001"]), ...rest], [{ id: "FR-404", reason: "x" }]), /unknown requirement FR-404/);
  assert.deepEqual(s.state.run.packages, []);
  const ok: any = await s.call("plan_packages", { packages: [w("WP01", ["T001"], ["FR-001", "contracts/cli.md"]), w("WP02", ["T002", "T003"], ["FR-001", "FR-002"])] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const ok2: any = await s.call("plan_packages", { packages: [w("WP01", ["T001", "T002", "T003"], ["FR-001", "FR-002"])], outOfScope: [{ id: "contracts/cli.md", reason: "later spec" }] });
  assert.equal(ok2.ok, true, JSON.stringify(ok2));
  assert.deepEqual(s.state.run.outOfScope, [{ id: "contracts/cli.md", reason: "later spec" }]);
  assert.deepEqual((s.state.run.packages as any[])[0].requirementIds, ["FR-001", "FR-002"]);
});

test("the brief quotes each assigned requirement and points to contract files", async () => {
  const s = await setupSupervisor();
  s.state.run.requirements = [
    { id: "FR-001", kind: "functional", text: "The greeter says hello\n  - with the name" },
    { id: "FR-002", kind: "functional", text: "not mine" },
    { id: "contracts/cli.md", kind: "contract", text: "CLI contract" },
  ];
  const w = { ...s.wp("WP01", ["T001", "T002", "T003"]), requirementIds: ["FR-001", "contracts/cli.md"] };
  assert.equal(((await s.call("plan_packages", { packages: [w], outOfScope: [{ id: "FR-002", reason: "n/a" }] })) as any).ok, true);
  await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const impl = s.state.run.agents.find((a) => a.role === "implementor")!;
  const text = s.host.threads.get(impl.id)!.messages[0];
  for (const want of ["## Requirements", "- FR-001: The greeter says hello\n  - with the name", "- contracts/cli.md: CLI contract (read specs/f/contracts/cli.md)"]) assert.ok(text.includes(want), want);
  assert.ok(!text.includes("not mine"));
});

async function withRequest() {
  const s = await setupSupervisor();
  s.state.run.requirements = [{ id: "FR-001", kind: "functional", text: "one" }, { id: "FR-002", kind: "functional", text: "two" }];
  const w = (id: string, tasks: string[], reqs: string[], deps: string[] = []) => ({ ...s.wp(id, tasks, deps), requirementIds: reqs });
  assert.equal(((await s.plan([w("WP01", ["T001"], ["FR-001"]), w("WP02", ["T002", "T003"], ["FR-002"])])) as any).ok, true);
  await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const impl = s.state.run.agents.find((a) => a.role === "implementor")!.id;
  const ask: any = await s.dispatch(impl, "request_decision", { question: "Which port?", context: "c" });
  assert.equal(ask.requestId, "D001");
  return { s, impl };
}

test("decide: needs choice and reasoning; scope of waivers and open tasks; Supervisor only", async () => {
  const { s, impl } = await withRequest();
  assert.match(((await s.call("decide", { requestId: "D001", choice: "8080" })) as any).error, /missing required parameter reasoning/);
  assert.match(((await s.call("decide", { requestId: "D001", reasoning: "r" })) as any).error, /missing required parameter choice/);
  assert.match(((await s.call("decide", { requestId: "D001", choice: "x", reasoning: "r", waiveRequirements: ["FR-002"] })) as any).error, /FR-002.*not assigned/);
  assert.match(((await s.call("decide", { requestId: "D001", choice: "x", reasoning: "r", allowOpenTasks: ["T002"] })) as any).error, /T002.*not a task of WP01/);
  assert.match(((await s.call("decide", { requestId: "D009", choice: "x", reasoning: "r" })) as any).error, /no open request D009/);
  assert.match(((await s.call("decide", { choice: "x", reasoning: "r", waiveRequirements: ["FR-001"] })) as any).error, /packageId/);
  assert.match(((await s.dispatch(impl, "decide", { choice: "x", reasoning: "r" })) as any).error, /implementor cannot call decide/);
  assert.equal(s.state.run.decisions![0].state, "open");
});

test("decide delivers to the asking agent; a later agent sees it in its brief; own-initiative decisions work", async () => {
  const { s, impl } = await withRequest();
  const r: any = await s.call("decide", { requestId: "D001", choice: "8080", reasoning: "unprivileged", waiveRequirements: ["FR-001"], allowOpenTasks: ["T001"] });
  assert.equal(r.ok, true, JSON.stringify(r));
  const d = s.state.run.decisions![0];
  assert.deepEqual([d.state, d.choice, d.reasoning, d.waiveRequirements, d.allowOpenTasks], ["decided", "8080", "unprivileged", ["FR-001"], ["T001"]]);
  assert.ok(s.host.threads.get(impl)!.messages.some((m) => m.includes("D001") && m.includes("8080")));
  assert.match(readFileSync(s.paths.board("WP01"), "utf8"), /Supervisor · decision\n[\s\S]*8080/);
  assert.ok(readJsonl<any>(s.paths.actions).some((a) => a.action === "decide"));
  assert.match(((await s.call("decide", { requestId: "D001", choice: "x", reasoning: "r" })) as any).error, /no open request D001/);

  // a fresh agent of the role gets the decision through the brief
  await s.call("replace_agent", { agentId: impl, guidance: "go on" });
  const next = s.state.run.agents.find((a) => a.role === "implementor" && a.state !== "terminated")!;
  const brief = s.host.threads.get(next.id)!.messages[0];
  assert.match(brief, /## Decisions[\s\S]*D001[\s\S]*8080[\s\S]*unprivileged[\s\S]*FR-001[\s\S]*T001/);

  // the asking agent ended before the decision: still recorded, delivery is rejected
  await s.dispatch(next.id, "request_decision", { question: "Second?", context: "c" });
  await s.router.terminate(next.id, "test");
  const late: any = await s.call("decide", { requestId: "D002", choice: "yes", reasoning: "r" });
  assert.equal(late.ok, true);
  assert.equal(s.state.run.decisions![1].state, "decided");

  // own initiative, no request
  const own: any = await s.call("decide", { packageId: "WP02", choice: "skip FR-002", reasoning: "r", waiveRequirements: ["FR-002"] });
  assert.equal(own.ok, true);
  assert.equal(s.state.run.decisions![2].id, "D003");
  assert.equal(s.state.run.decisions![2].state, "decided");
});

test("status_report lists open decision requests with their age", async () => {
  const { s } = await withRequest();
  s.clock.advance(5 * 60000);
  const r: any = await s.call("status_report");
  assert.equal(r.openDecisions.length, 1);
  assert.deepEqual([r.openDecisions[0].id, r.openDecisions[0].packageId, r.openDecisions[0].question], ["D001", "WP01", "Which port?"]);
  assert.equal(typeof r.openDecisions[0].ageMinutes, "number");
});

test("verify_package: reported-open task must stay unticked on base, done ones ticked", async () => {
  const { setupRun } = await import("../helpers/run-setup.ts");
  const { runPaths } = await import("../../src/core/store.ts");
  const { supervisorHandlers } = await import("../../src/core/tools/supervisor.ts");
  const s = await setupRun();
  await s.toAccepting();
  s.state.run.decisions = [{ id: "D001", state: "decided", question: "q", context: "", options: [], requirementIds: [], taskIds: [], raisedAt: "", waiveRequirements: [], allowOpenTasks: ["T003"] }];
  const r: any = await s.call("acceptor", "complete_package", { summary: "ok", evidence: "ran npm test: pass", uiTesting: "not_applicable", notApplicableReason: "library", tasks: allDone(s.state.run, "WP01", ["T003"]) });
  assert.equal(r.ok, true, JSON.stringify(r));
  const verify = async () => (await supervisorHandlers.verify_package({
    ctx: { repoRoot: s.repo, paths: runPaths(s.repo, "r") } as any,
    run: s.state.run, params: { packageId: "WP01" }, now: "", agent: null as any, wp: null as any, att: null as any, worktree: "",
  }) as any).result;
  assert.deepEqual(await verify(), { pass: true, gaps: [] });
  // tick the open task on base: now it contradicts the report
  const tasks = readFileSync(join(s.repo, "specs/f/tasks.md"), "utf8");
  commitFiles(s.repo, { "specs/f/tasks.md": tasks.replace("- [ ] T003", "- [X] T003") }, "tick T003");
  const bad = await verify();
  assert.equal(bad.pass, false);
  assert.match(bad.gaps.join(), /reported open but checked off.*T003/);
});

// --- feature review (spec 003, US1) ---

/** WP01 (all tasks) merged, and a finished feature-review round 1 with one major and one minor finding. */
async function afterRound(o: { max?: number } = {}) {
  const s = await setupSupervisor();
  await s.plan([s.wp("WP01", ["T001", "T002", "T003"])]);
  const wp = s.state.run.packages[0];
  s.state.run = {
    ...s.state.run,
    config: { ...s.state.run.config, maxFeatureReviewRounds: o.max ?? 2 },
    tasks: s.state.run.tasks.map((t) => ({ ...t, done: true })),
    packages: [{ ...wp, state: "merged", attempts: [{ n: 1, outcome: "merged", agents: {} } as any] }],
    featureReviews: [{
      round: 1, state: "done", worktreePath: "w", baseRange: "a..b", startedAt: "t", summary: "s", releaseNotes: [],
      findings: [
        { id: "R1-F1", severity: "major", text: "login ignores the lockout", locations: ["src/auth.ts:12", "src/ui.ts"] },
        { id: "R1-F2", severity: "minor", text: "typo in help text", locations: [] },
      ],
    }],
  };
  return s;
}
const fix = (id: string, fixes: string[], extra: Record<string, unknown> = {}) =>
  ({ id, title: `Fix ${id}`, brief: "fix it", taskIds: [], dependsOn: [], groupingReason: "r", fixes, ...extra });

test("finish_run is rejected while a round is due, running, or below the limit with unresolved findings", async () => {
  const s = await setupSupervisor();
  await s.plan([s.wp("WP01", ["T001", "T002", "T003"])]);
  const wp = s.state.run.packages[0];
  s.state.run = { ...s.state.run, packages: [{ ...wp, state: "merged", attempts: [{ n: 1, outcome: "merged", agents: {} } as any] }] };
  const due: any = await s.call("finish_run", { report: "r" });
  assert.equal(due.ok, false);
  assert.match(due.error, /feature review/);
  assert.ok(due.allowedNext.includes("status_report"));

  const round = { round: 1, state: "running" as const, worktreePath: "w", baseRange: "a..b", startedAt: "t", findings: [], releaseNotes: [] };
  s.state.run = { ...s.state.run, featureReviews: [round] };
  const running: any = await s.call("finish_run", { report: "r" });
  assert.match(running.error, /running/);

  const open = await afterRound();
  const unresolved: any = await open.call("finish_run", { report: "r" });
  assert.match(unresolved.error, /R1-F1, R1-F2/);
  assert.ok(unresolved.allowedNext.includes("plan_packages") && unresolved.allowedNext.includes("decide"));
});

test("finish_run is allowed at the round limit with unresolved findings (they become residual)", async () => {
  const s = await afterRound({ max: 1 });
  const r: any = await s.call("finish_run", { report: "r" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(s.state.run.status, "ended_incomplete"); // an unresolved major at the limit
});

test("plan_packages: a fix package has fixes and no tasks; it needs tasks or fixes, and fixes of the last done round", async () => {
  const s = await afterRound();
  const err = async (...pkgs: unknown[]) => ((await s.plan(pkgs)) as any).error as string;
  assert.match(await err({ ...fix("WP02", []) }), /neither tasks nor fixes/);
  assert.match(await err(fix("WP02", ["R9-F1"])), /R9-F1 is not an unresolved finding of the last feature review/);
  assert.match(await err(fix("WP02", ["R1-F1"]), fix("WP03", ["R1-F1"])), /R1-F1 .*both|twice|appears in both/);
  assert.match(await err({ ...s.wp("WP02", []) }), /neither tasks nor fixes/);
  const ok: any = await s.plan([fix("WP02", ["R1-F1"]), fix("WP03", ["R1-F2"], { dependsOn: ["WP02"] })]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const found = s.state.run.featureReviews![0].findings;
  assert.deepEqual(found.map((f) => f.resolvedBy), [{ packageId: "WP02" }, { packageId: "WP03" }]);
  assert.deepEqual(s.state.run.packages.map((p) => p.fixes ?? null), [null, ["R1-F1"], ["R1-F2"]]);
  // a re-plan of the planned fix packages releases the findings they held
  const re: any = await s.plan([fix("WP02", ["R1-F1"])]);
  assert.equal(re.ok, true, JSON.stringify(re));
  assert.deepEqual(s.state.run.featureReviews![0].findings.map((f) => f.resolvedBy), [{ packageId: "WP02" }, undefined]);
});

test("a fix package's brief quotes its findings with their locations", async () => {
  const s = await afterRound();
  await s.plan([fix("WP02", ["R1-F1"])]);
  await s.call("start_attempt", { packageId: "WP02", mode: "fresh" });
  const brief = s.host.threads.get(s.state.run.agents.find((a) => a.role === "implementor")!.id)!.messages.at(-1)!;
  assert.match(brief, /R1-F1/);
  assert.match(brief, /login ignores the lockout/);
  assert.match(brief, /src\/auth\.ts:12/);
  assert.doesNotMatch(brief, /typo in help text/);
});

test("decide with findingIds resolves them; ids must be unresolved findings of the last round", async () => {
  const s = await afterRound();
  const bad: any = await s.call("decide", { choice: "c", reasoning: "r", findingIds: ["R7-F1"] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /R7-F1/);
  const ok: any = await s.call("decide", { choice: "accept as is", reasoning: "cosmetic", findingIds: ["R1-F2"] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(s.state.run.featureReviews![0].findings.map((f) => f.resolvedBy), [undefined, { decisionId: ok.decisionId }]);
  assert.deepEqual(s.state.run.decisions![0].findingIds, ["R1-F2"]);
  const again: any = await s.call("decide", { choice: "c", reasoning: "r", findingIds: ["R1-F2"] });
  assert.equal(again.ok, false); // already resolved
});

async function withVerification() {
  const s = await setupSupervisor();
  s.state.run.requirements = [
    { id: "FR-001", kind: "functional", text: "f" },
    { id: "SC-001", kind: "success", text: "fast" },
    { id: "US1-AS1", kind: "scenario", text: "login works" },
    { id: "SC-002", kind: "success", text: "later" },
  ];
  const v = (requirementId: string, over: Record<string, unknown> = {}) => ({ requirementId, method: "test", needs: [], gaps: [], ...over });
  const pkgs = [{ ...s.wp("WP01", ["T001", "T002", "T003"]), requirementIds: ["FR-001", "SC-001", "US1-AS1"] }];
  const plan = (verification?: unknown, extra: Record<string, unknown> = {}) =>
    s.call("plan_packages", { packages: pkgs, outOfScope: [{ id: "SC-002", reason: "later" }], ...(verification ? { verification } : {}), ...extra }) as Promise<any>;
  return { s, v, plan };
}

test("plan_packages rejects bad verification entries, naming each; out-of-scope requirements need none", async () => {
  const { s, v, plan } = await withVerification();
  assert.match((await plan()).error, /verification.*SC-001.*US1-AS1|SC-001, US1-AS1/);
  assert.match((await plan([v("SC-001")])).error, /missing.*US1-AS1/);
  assert.match((await plan([v("SC-001"), v("SC-001"), v("US1-AS1")])).error, /duplicate.*SC-001/);
  assert.match((await plan([v("SC-001"), v("US1-AS1"), v("FR-404")])).error, /unknown requirement FR-404/);
  assert.match((await plan([v("SC-001"), v("US1-AS1"), v("FR-001")])).error, /FR-001.*success or scenario/);
  assert.match((await plan([v("SC-001"), v("US1-AS1", { method: "guess" })])).error, /US1-AS1.*method/);
  assert.match((await plan([v("SC-001", { needs: ["a"], gaps: ["b"] }), v("US1-AS1")])).error, /SC-001.*gaps.*b/);
  assert.deepEqual(s.state.run.packages, []);
  const ok = await plan([v("SC-001"), v("US1-AS1")]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(s.state.run.verification!.map((e) => e.requirementId), ["SC-001", "US1-AS1"]);
});

test("start_attempt waits for the decision on a gap; decide with gapRequirementIds settles it and the brief shows both", async () => {
  const { s, v, plan } = await withVerification();
  assert.equal((await plan([v("SC-001", { method: "manual", needs: ["a browser"], gaps: ["a browser"] }), v("US1-AS1", { needs: ["db"] })])).ok, true);
  const blocked: any = await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /SC-001/);
  assert.deepEqual(blocked.allowedNext, ["decide"]);
  const bad: any = await s.call("decide", { choice: "c", reasoning: "r", gapRequirementIds: ["US1-AS1"] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /US1-AS1/);
  const d: any = await s.call("decide", { choice: "verify by reading the HTML", reasoning: "no browser", gapRequirementIds: ["SC-001"] });
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(s.state.run.verification!.find((e) => e.requirementId === "SC-001")!.gapDecisionId, d.decisionId);
  assert.deepEqual(s.state.run.decisions![0].gapRequirementIds, ["SC-001"]);
  // a decided entry is fixed; an undecided one may change in a re-plan
  assert.match(((await plan([v("SC-001"), v("US1-AS1")])) as any).error, /SC-001.*decision/);
  assert.equal((await s.call("start_attempt", { packageId: "WP01", mode: "fresh" }) as any).ok, true);
  const brief = s.host.threads.get(s.state.run.agents.find((a) => a.role === "implementor")!.id)!.messages.at(-1)!;
  for (const want of ["## Verification", "SC-001", "manual", "a browser", "verify by reading the HTML", "US1-AS1", "db"]) assert.ok(brief.includes(want), want);
  const r: any = await s.call("status_report");
  assert.deepEqual(r.verificationGaps, [{ requirementId: "SC-001", gaps: ["a browser"], decided: true }]);
});

test("a re-plan may omit verification and keeps the stored entries", async () => {
  const { s, v, plan } = await withVerification();
  assert.equal((await plan([v("SC-001"), v("US1-AS1")])).ok, true);
  assert.equal((await plan()).ok, true);
  assert.equal(s.state.run.verification!.length, 2);
});
