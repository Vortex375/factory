// US1 of spec 002 on FakeHost: requirements are assigned, reported by Reviewer and Acceptor, and land in the ledger.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { requirementStatus } from "../../src/core/ledger.ts";
import { startRun } from "../../src/core/run.ts";
import { readJsonl, runPaths } from "../../src/core/store.ts";
import type { LedgerEntry, Role } from "../../src/core/types.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import { cleanFeatureReview } from "../helpers/feature-review.ts";
import { commitFiles, createTempRepo } from "../helpers/git.ts";
import { allDone, planWithAll, reportFor } from "../helpers/ledger.ts";

async function boot(t: TestContext) {
  const stage = mkdtempSync(join(tmpdir(), "factory-stage-"));
  mkdirSync(join(stage, "specs", "001-sample"), { recursive: true });
  cpSync(join(import.meta.dirname, "..", "fixtures", "sample-001"), join(stage, "specs", "001-sample"), { recursive: true });
  const repo = createTempRepo({ fixtureDir: stage });
  const h = await startRun({ repoRoot: repo, featureDir: "specs/001-sample", overrides: { defaultModel: "m", dashboardPort: 0 }, host: new FakeHost(), bindingsDir: join(stage, "bindings") });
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
  const agent = (role: Role) => h.state.run.agents.find((a) => a.role === role && a.packageId === "WP01" && a.state !== "terminated")!.id;
  const sup = h.state.run.supervisorAgentId!;
  const run = h.state.run;
  return { h, paths, call, agent, sup, run };
}

test("plan with requirements -> review report -> completion with one not_verifiable -> merged; ledger and status", async (t) => {
  const { h, paths, call, agent, sup, run } = await boot(t);
  assert.ok(run.requirements!.length > 3);

  const pkg = { id: "WP01", title: "All", brief: "b", taskIds: run.tasks.map((t) => t.id), dependsOn: [], groupingReason: "r" };
  const bad = await call(sup, "plan_packages", { reason: "t", packages: [pkg] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /requirementIds|unassigned requirements/);
  const plan = await call(sup, "plan_packages", { reason: "t", ...planWithAll(run, [pkg]) });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.equal((await call(sup, "start_attempt", { reason: "t", packageId: "WP01", mode: "fresh" })).ok, true);

  commitFiles(h.state.run.packages[0].attempts[0].worktreePath, { "a.txt": "v1\n" }, "work");
  assert.equal((await call(agent("implementor"), "handoff_to_review", { summary: "done" })).ok, true);
  const rev = await call(agent("reviewer"), "review_verdict", { verdict: "approve", summary: "ok", requirements: reportFor(h.state.run, "WP01"), unplannedFiles: [{ path: "a.txt", justification: "marker file of the scripted run" }] });
  assert.equal(rev.ok, true, JSON.stringify(rev));
  const nv = h.state.run.requirements![0].id;
  const acc = agent("acceptor");
  assert.equal((await call(acc, "sync_with_base")).ok, true);
  const done = await call(acc, "complete_package", {
    summary: "ok", evidence: "ran node --test: pass", uiTesting: "not_applicable", notApplicableReason: "library", tasks: allDone(h.state.run, "WP01"),
    requirements: reportFor(h.state.run, "WP01", { [nv]: { status: "not_verifiable", reason: "needs a browser", evidence: undefined } }),
  });
  assert.equal(done.ok, true, JSON.stringify(done));

  const ledger = readJsonl<LedgerEntry>(paths.ledger);
  const n = h.state.run.requirements!.length;
  assert.equal(ledger.length, 2 * n);
  assert.equal(ledger.filter((l) => l.role === "reviewer").length, n);
  assert.deepEqual(ledger.find((l) => l.role === "acceptor" && l.requirementId === nv)?.status, "not_verifiable");
  const status = requirementStatus(h.state.run, ledger);
  assert.equal(status.get(nv), "not_verifiable");
  assert.equal(status.get(h.state.run.requirements![1].id), "met");
});

test("US3: not_met -> request_decision -> decide waives it -> review passes without it -> merged -> ended_incomplete with the decision in report.md", async (t) => {
  const { h, paths, call, agent, sup, run } = await boot(t);
  const pkg = { id: "WP01", title: "All", brief: "b", taskIds: run.tasks.map((x) => x.id), dependsOn: [], groupingReason: "r" };
  assert.equal((await call(sup, "plan_packages", { reason: "t", ...planWithAll(run, [pkg]) })).ok, true);
  assert.equal((await call(sup, "start_attempt", { reason: "t", packageId: "WP01", mode: "fresh" })).ok, true);
  const wt = () => h.state.run.packages[0].attempts.at(-1)!.worktreePath;
  commitFiles(wt(), { "a.txt": "v1\n" }, "work");
  assert.equal((await call(agent("implementor"), "handoff_to_review", { summary: "done" })).ok, true);
  const target = h.state.run.requirements![0].id;
  const rev = await call(agent("reviewer"), "review_verdict", { verdict: "changes", summary: "x", requirements: reportFor(h.state.run, "WP01", { [target]: { status: "not_met", reason: "target unreachable", evidence: undefined } }) });
  assert.equal(rev.ok, true, JSON.stringify(rev));

  const ask = await call(agent("implementor"), "request_decision", { question: "Target is unreachable, what now?", context: "no device", requirementIds: [target] });
  assert.equal(ask.requestId, "D001");
  const dec = await call(sup, "decide", { reason: "t", requestId: "D001", choice: "waive it", reasoning: "cannot be built here", waiveRequirements: [target] });
  assert.equal(dec.ok, true, JSON.stringify(dec));

  commitFiles(wt(), { "a.txt": "v2\n" }, "more");
  assert.equal((await call(agent("implementor"), "handoff_to_review", { summary: "again" })).ok, true);
  const without = reportFor(h.state.run, "WP01").filter((e) => e.id !== target);
  const rev2 = await call(agent("reviewer"), "review_verdict", { verdict: "approve", summary: "ok", requirements: without, unplannedFiles: [{ path: "a.txt", justification: "marker file of the scripted run" }] });
  assert.equal(rev2.ok, true, JSON.stringify(rev2));
  const acc = agent("acceptor");
  assert.equal((await call(acc, "sync_with_base")).ok, true);
  const done = await call(acc, "complete_package", { summary: "ok", evidence: "ran node --test: pass", uiTesting: "not_applicable", notApplicableReason: "library", tasks: allDone(h.state.run, "WP01"), requirements: without });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(h.state.run.packages[0].state, "merged");

  await cleanFeatureReview(() => h.state.run, call);
  const fin = await call(sup, "finish_run", { reason: "t", report: "narrative" });
  assert.equal(fin.status, "ended_incomplete", JSON.stringify(fin));
  const md = readFileSync(paths.report, "utf8");
  assert.match(md, /Decisions made by the Supervisor[\s\S]*D001[\s\S]*cannot be built here/);
  assert.match(md, new RegExp(`${target.replace("/", "\\/")} \\| \\w+ \\| waived`));
});
