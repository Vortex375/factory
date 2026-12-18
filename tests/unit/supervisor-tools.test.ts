import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { git } from "../helpers/git.ts";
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
