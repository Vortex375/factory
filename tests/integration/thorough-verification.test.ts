// US1 of spec 003 on FakeHost: the whole feature is reviewed after the last package merges; findings are fixed or decided in rounds.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { buildSnapshot } from "../../src/core/dashboard.ts";
import { startRun } from "../../src/core/run.ts";
import { readJsonl, runPaths } from "../../src/core/store.ts";
import type { SupervisorAction } from "../../src/core/types.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import { commitFiles, createTempRepo, git } from "../helpers/git.ts";
import { allDone, planWithAll, reportFor } from "../helpers/ledger.ts";

async function boot(t: TestContext, overrides: Record<string, unknown> = {}) {
  const stage = mkdtempSync(join(tmpdir(), "factory-stage-"));
  mkdirSync(join(stage, "specs", "001-sample"), { recursive: true });
  cpSync(join(import.meta.dirname, "..", "fixtures", "sample-001"), join(stage, "specs", "001-sample"), { recursive: true });
  writeFileSync(join(stage, "AGENTS.md"), "# Agent instructions\n");
  const repo = createTempRepo({ fixtureDir: stage });
  const host = new FakeHost();
  const bindingsDir = join(stage, "bindings");
  const start = () => startRun({ repoRoot: repo, featureDir: "specs/001-sample", overrides: { defaultModel: "m", dashboardPort: 0, ...overrides }, host, bindingsDir });
  let h = await start();
  t.after(() => h.stop());
  const paths = runPaths(repo, "001-sample");
  const call = (threadId: string, name: string, params: Record<string, unknown> = {}): Promise<any> =>
    new Promise((resolve, reject) => {
      const req = request({ socketPath: paths.sock, path: `/v1/tools/${name}`, method: "POST", headers: { "X-Factory-Thread": threadId } }, (res) => {
        let s = "";
        res.on("data", (c) => (s += c));
        res.on("end", () => (res.statusCode === 200 ? resolve(JSON.parse(s)) : reject(new Error(`HTTP ${res.statusCode} ${s}`))));
      });
      req.on("error", reject);
      req.end(JSON.stringify(params));
    });
  const live = (role: string, wp?: string) => h.state.run.agents.find((a) => a.role === role && a.packageId === wp && a.state !== "terminated")!;
  const sup = () => h.state.run.supervisorAgentId!;
  const s = async (name: string, params: Record<string, unknown>) => {
    const r = await call(sup(), name, { reason: "test", ...params });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r;
  };
  /** One package through implement, review, accept and merge. */
  async function ship(wp: string, file: string, withRequirements = true) {
    const wt = h.state.run.packages.find((p) => p.id === wp)!.attempts[0].worktreePath;
    commitFiles(wt, { [file]: `${wp}\n` }, `${wp} work`);
    assert.equal((await call(live("implementor", wp).id, "handoff_to_review", { summary: "done" })).ok, true);
    const requirements = withRequirements ? reportFor(h.state.run, wp) : undefined;
    assert.equal((await call(live("reviewer", wp).id, "review_verdict", { verdict: "approve", summary: "ok", requirements, unplannedFiles: [{ path: file, justification: "marker file of the scripted run" }] })).ok, true);
    const acc = live("acceptor", wp).id;
    assert.equal((await call(acc, "sync_with_base")).ok, true);
    const r = await call(acc, "complete_package", { summary: "ok", evidence: "ran node --test: pass", uiTesting: "not_applicable", notApplicableReason: "library", requirements, tasks: allDone(h.state.run, wp) });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  async function shipTwo() {
    await s("plan_packages", planWithAll(h.state.run, [
      { id: "WP01", title: "Core", brief: "b", taskIds: ["T001", "T002", "T003"], dependsOn: [], groupingReason: "r" },
      { id: "WP02", title: "Page", brief: "b", taskIds: ["T004", "T005", "T006", "T007", "T008"], dependsOn: [], groupingReason: "r" },
    ]));
    for (const id of ["WP01", "WP02"]) await s("start_attempt", { packageId: id, mode: "fresh" });
    await ship("WP01", "a.txt");
    await ship("WP02", "b.txt");
  }
  const reviewer = () => h.state.run.agents.find((a) => a.role === "featureReviewer" && a.state !== "terminated");
  const actions = () => readJsonl<SupervisorAction>(paths.actions).map((a) => a.action);
  return { repo, host, paths, call, live, sup, s, ship, shipTwo, reviewer, actions, get h() { return h; }, restart: async () => { await h.abandon(); h = await start(); return h; } };
}

test("US1: round 1 reports a major finding; a task-less fix package fixes it; round 2 is clean; the run finishes", async (t) => {
  const b = await boot(t);
  await b.shipTwo();

  // the round started by itself, in a detached worktree at the base head
  const r1 = b.reviewer()!;
  assert.equal(r1.title, "Feature - Reviewer");
  assert.equal(r1.round, 1);
  const round = b.h.state.run.featureReviews![0];
  assert.equal(round.state, "running");
  assert.equal(round.agentId, r1.id);
  const wt = join(b.repo, round.worktreePath);
  assert.ok(existsSync(wt));
  assert.equal(git(wt, "rev-parse", "HEAD"), git(b.repo, "rev-parse", "main"));
  assert.throws(() => git(wt, "symbolic-ref", "-q", "HEAD")); // detached
  assert.equal(b.host.threads.get(r1.id)!.worktreePath, wt);
  assert.ok(b.actions().includes("core.feature_review_started"));

  // finish_run is refused while it runs
  const early = await b.call(b.sup(), "finish_run", { reason: "t", report: "r" });
  assert.equal(early.ok, false);
  assert.match(early.error, /feature review/);
  assert.equal((await b.call(r1.id, "feature_review_read")).ok, true);
  assert.equal((await b.call(r1.id, "review_verdict", { verdict: "approve", summary: "x" })).ok, false); // not its tool

  const verdict = await b.call(r1.id, "feature_review_verdict", {
    summary: "mostly fine", releaseNotes: ["clear the cache after upgrading"],
    findings: [{ severity: "major", text: "greeting is not escaped", locations: ["b.txt:1", "a.txt"] }],
  });
  assert.deepEqual(verdict.findingIds, ["R1-F1"], JSON.stringify(verdict));
  assert.equal(b.h.state.run.featureReviews![0].state, "done");
  assert.ok(!existsSync(wt));
  assert.equal(b.reviewer(), undefined);
  assert.equal(b.h.state.run.agents.find((a) => a.id === r1.id)!.state, "terminated");
  assert.match(readFileSync(join(b.paths.boards, "FEATURE.md"), "utf8"), /R1-F1/);
  assert.ok(b.actions().includes("core.feature_review_done"));

  const blocked = await b.call(b.sup(), "finish_run", { reason: "t", report: "r" });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.allowedNext.includes("plan_packages"));

  // a fix package without tasks goes through the normal pipeline
  await b.s("plan_packages", { packages: [{ id: "WP03", title: "Escape", brief: "escape output", taskIds: [], dependsOn: [], groupingReason: "fix", fixes: ["R1-F1"] }] });
  assert.deepEqual(b.h.state.run.featureReviews![0].findings[0].resolvedBy, { packageId: "WP03" });
  assert.equal(b.reviewer(), undefined); // not before the fix is merged
  await b.s("start_attempt", { packageId: "WP03", mode: "fresh" });
  await b.ship("WP03", "c.txt", false);

  // round 2: a fresh reviewer; a core restart re-adopts it
  const r2 = b.reviewer()!;
  assert.equal(r2.title, "Feature - Reviewer (round 2)");
  assert.notEqual(r2.id, r1.id);
  const threads = b.host.threads.size;
  const h2 = await b.restart();
  assert.equal(b.host.threads.size, threads);
  assert.equal(h2.state.run.featureReviews![1].agentId, r2.id);
  assert.equal(h2.state.run.agents.find((a) => a.id === r2.id)!.state !== "terminated", true);
  assert.equal((await b.call(r2.id, "feature_review_verdict", { summary: "clean", findings: [] })).ok, true);
  assert.equal(h2.state.run.featureReviews!.length, 2);

  const fin = await b.call(b.sup(), "finish_run", { reason: "t", report: "narrative" });
  assert.equal(fin.status, "finished", JSON.stringify(fin));
  const md = readFileSync(b.paths.report, "utf8");
  assert.match(md, /## Feature review[^]*R1-F1[^]*WP03/);
  assert.match(md, /clear the cache after upgrading \(feature review round 1\)/);
});

test("US1: a round whose start failed is started by the Supervisor's next successful call", async (t) => {
  const b = await boot(t);
  // a stray folder where round 1's worktree goes makes its start fail (it is not a git worktree)
  const stray = join(b.repo, ".factory", "001-sample", "worktrees", "feature-r1");
  mkdirSync(stray, { recursive: true });
  writeFileSync(join(stray, "x"), "x");
  await b.shipTwo();
  assert.equal(b.h.state.run.featureReviews?.length ?? 0, 0);
  assert.equal((await b.call(b.sup(), "finish_run", { reason: "t", report: "r" })).ok, false);
  rmSync(stray, { recursive: true });
  await b.s("status_report", {});
  assert.equal(b.h.state.run.featureReviews![0].state, "running");
  assert.ok(b.reviewer());
});

test("US1: a core restart relaunches a round whose reviewer thread is gone", async (t) => {
  const b = await boot(t);
  await b.shipTwo();
  const r1 = b.reviewer()!;
  await b.h.abandon();
  b.host.setStatus(r1.id, { alive: false });
  const h2 = await b.restart();
  const r1b = h2.state.run.agents.find((a) => a.role === "featureReviewer" && a.state !== "terminated")!;
  assert.notEqual(r1b.id, r1.id);
  assert.equal(r1b.title, "Feature - Reviewer");
  assert.equal(h2.state.run.featureReviews!.length, 1);
  assert.equal(h2.state.run.featureReviews![0].agentId, r1b.id);
});

test("US1: with one round allowed, a finding left by a decision lets the run finish; an unresolved major makes it incomplete", async (t) => {
  const b = await boot(t, { maxFeatureReviewRounds: 1 });
  await b.shipTwo();
  const rid = b.reviewer()!.id;
  await b.call(rid, "feature_review_verdict", { summary: "s", findings: [{ severity: "minor", text: "naming", locations: ["a.txt"] }] });
  const blocked = await b.call(b.sup(), "finish_run", { reason: "t", report: "r" }); // at the limit the minor is residual
  assert.equal(blocked.ok, true, JSON.stringify(blocked));
  assert.equal(blocked.status, "finished");

  const c = await boot(t, { maxFeatureReviewRounds: 1 });
  await c.shipTwo();
  await c.call(c.reviewer()!.id, "feature_review_verdict", { summary: "s", findings: [{ severity: "major", text: "broken", locations: ["a.txt"] }] });
  const fin = await c.call(c.sup(), "finish_run", { reason: "t", report: "r" });
  assert.equal(fin.status, "ended_incomplete", JSON.stringify(fin));
  assert.match(readFileSync(c.paths.report, "utf8"), /R1-F1/);

  const d = await boot(t, { maxFeatureReviewRounds: 1 });
  await d.shipTwo();
  await d.call(d.reviewer()!.id, "feature_review_verdict", { summary: "s", findings: [{ severity: "major", text: "broken", locations: ["a.txt"] }] });
  await d.s("decide", { choice: "accept", reasoning: "known limitation", findingIds: ["R1-F1"] });
  const fin2 = await d.call(d.sup(), "finish_run", { reason: "t", report: "r" });
  assert.equal(fin2.status, "finished", JSON.stringify(fin2));
});

test("US2: verification gaps are in the snapshot right after plan_packages", async (t) => {
  const b = await boot(t);
  const run = b.h.state.run;
  const verification = run.requirements!.filter((r) => r.kind === "success" || r.kind === "scenario")
    .map((r, i) => ({ requirementId: r.id, method: "manual", needs: i ? [] : ["a browser"], gaps: i ? [] : ["a browser"] }));
  await b.s("plan_packages", { ...planWithAll(run, [{ id: "WP01", title: "All", brief: "b", taskIds: run.tasks.map((x) => x.id), dependsOn: [], groupingReason: "r" }]), verification });
  const snap = buildSnapshot(b.h.state.run, []);
  assert.deepEqual(snap.verification.filter((e) => e.gaps.length).map((e) => [e.requirementId, e.gaps, e.decided]), [[verification[0].requirementId, ["a browser"], false]]);
});

test("US3: an unplanned file is listed at handoff and an approval must address it; every brief lists the standards documents", async (t) => {
  const b = await boot(t);
  await b.s("plan_packages", planWithAll(b.h.state.run, [{ id: "WP01", title: "Core", brief: "b", taskIds: ["T001", "T002", "T003"], dependsOn: [], groupingReason: "r" },
    { id: "WP02", title: "Page", brief: "b", taskIds: ["T004", "T005", "T006", "T007", "T008"], dependsOn: [], groupingReason: "r" }]));
  await b.s("start_attempt", { packageId: "WP01", mode: "fresh" });
  const wt = b.h.state.run.packages[0].attempts[0].worktreePath;
  commitFiles(wt, { "package.json": "{}\n", "notes/scratch.txt": "x\n" }, "work");
  assert.equal((await b.call(b.live("implementor", "WP01").id, "handoff_to_review", { summary: "done" })).ok, true);
  const rev = b.live("reviewer", "WP01").id;
  const msg = b.host.threads.get(rev)!.messages[0];
  assert.match(msg, /- notes\/scratch\.txt \(unplanned\)/);
  assert.doesNotMatch(msg, /package\.json \(unplanned\)/);
  assert.match(b.host.threads.get(b.live("implementor", "WP01").id)!.messages[0], /## Standards documents\nAGENTS\.md/);
  const requirements = reportFor(b.h.state.run, "WP01");
  const no = await b.call(rev, "review_verdict", { verdict: "approve", summary: "ok", requirements });
  assert.equal(no.ok, false);
  assert.match(no.error, /notes\/scratch\.txt/);
  const yes = await b.call(rev, "review_verdict", { verdict: "approve", summary: "ok", requirements, unplannedFiles: [{ path: "notes/scratch.txt", justification: "scratch notes for the reviewer" }] });
  assert.equal(yes.ok, true, JSON.stringify(yes));
});
