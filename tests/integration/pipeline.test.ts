// US1 end to end on FakeHost: scripted agents call the core API over its unix socket.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "../../src/core/run.ts";
import { loadSnapshot, runPaths } from "../../src/core/store.ts";
import { parseTasks } from "../../src/core/tasks.ts";
import type { Role } from "../../src/core/types.ts";
import { allDone, planWithAll, reportFor } from "../helpers/ledger.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import { cleanFeatureReview } from "../helpers/feature-review.ts";
import { commitFiles, createTempRepo, git } from "../helpers/git.ts";

const fixture = join(import.meta.dirname, "..", "fixtures", "sample-001");

test("two packages go implement -> review -> fix -> approve -> accept -> merge, then the run finishes", async (t) => {
  const stage = mkdtempSync(join(tmpdir(), "factory-stage-"));
  mkdirSync(join(stage, "specs", "001-sample"), { recursive: true });
  cpSync(fixture, join(stage, "specs", "001-sample"), { recursive: true });
  const repo = createTempRepo({ fixtureDir: stage });
  const host = new FakeHost();
  const h = await startRun({
    repoRoot: repo, featureDir: "specs/001-sample", overrides: { defaultModel: "m", dashboardPort: 0 }, host,
    bindingsDir: join(stage, "bindings"),
  });
  const paths = runPaths(repo, "001-sample");
  t.after(() => h.stop());
  const baseSha = git(repo, "rev-parse", "HEAD");
  assert.equal(h.state.run.baseBranch, "main");
  assert.equal(h.state.run.baseShaAtStart, baseSha);
  assert.ok(existsSync(paths.pid));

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
  const agent = (role: Role, wp?: string) =>
    h.state.run.agents.find((a) => a.role === role && a.packageId === wp && a.state !== "terminated")!.id;

  const sup = h.state.run.supervisorAgentId!;
  const s = async (name: string, params: Record<string, unknown>) => {
    const r = await call(sup, name, { reason: "test", ...params });
    assert.equal(r.ok, true, JSON.stringify(r));
    return r;
  };
  await s("plan_packages", planWithAll(h.state.run, [
    { id: "WP01", title: "Greeter core", brief: "setup + CLI", taskIds: ["T001", "T002", "T003"], dependsOn: [], groupingReason: "setup and US1" },
    { id: "WP02", title: "Page and polish", brief: "page, version, readme", taskIds: ["T004", "T005", "T006", "T007", "T008"], dependsOn: [], groupingReason: "US2, US3, polish" },
  ]));
  for (const id of ["WP01", "WP02"]) await s("start_attempt", { packageId: id, mode: "fresh" });

  for (const [wp, file] of [["WP01", "a.txt"], ["WP02", "b.txt"]]) {
    const wt = h.state.run.packages.find((p) => p.id === wp)!.attempts[0].worktreePath;
    const impl = agent("implementor", wp);
    commitFiles(wt, { [file]: "v1\n" }, `${wp} work`);
    assert.equal((await call(impl, "handoff_to_review", { summary: "done" })).ok, true);
    const rev = agent("reviewer", wp);
    assert.equal((await call(rev, "review_verdict", { verdict: "changes", summary: "nits", findings: [{ severity: "minor", text: "rename" }], requirements: reportFor(h.state.run, wp), unplannedFiles: [{ path: file, justification: "marker file of the scripted run" }] })).ok, true);
    commitFiles(wt, { [file]: "v2\n" }, `${wp} fix`);
    assert.equal((await call(impl, "handoff_to_review", { summary: "fixed" })).ok, true);
    assert.equal((await call(rev, "review_verdict", { verdict: "approve", summary: "ok", requirements: reportFor(h.state.run, wp), unplannedFiles: [{ path: file, justification: "marker file of the scripted run" }] })).ok, true);
  }
  for (const wp of ["WP01", "WP02"]) {
    const acc = agent("acceptor", wp);
    assert.equal((await call(acc, "sync_with_base")).ok, true);
    const r = await call(acc, "complete_package", { summary: "ok", evidence: "ran node --test: pass", uiTesting: "not_applicable", notApplicableReason: "library", requirements: reportFor(h.state.run, wp), tasks: allDone(h.state.run, wp) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal((await s("verify_package", { packageId: wp })).pass, true);
    await s("cleanup_package", { packageId: wp });
  }
  assert.equal(h.state.run.status, "running");
  await cleanFeatureReview(() => h.state.run, call);
  await s("finish_run", { report: "# Report\nall merged" });
  const end = await h.done;
  assert.equal(end.status, "finished");

  // merge commits, checked tasks on base
  const merges = git(repo, "log", "main", "--format=%s", "--grep=^factory: merge").split("\n");
  assert.deepEqual(merges.map((m) => m.split(" ")[2]).sort(), ["WP01", "WP02"]);
  assert.ok(parseTasks(readFileSync(join(repo, "specs/001-sample/tasks.md"), "utf8")).every((t) => t.done));
  assert.equal(git(repo, "show", "main:a.txt"), "v2");
  assert.equal(git(repo, "show", "main:b.txt"), "v2");

  // run folder
  const snap = loadSnapshot(paths);
  assert.equal(snap.run.status, "finished");
  assert.ok(snap.run.packages.every((p) => p.state === "merged"));
  assert.match(snap.boards.WP01, /Reviewer · attempt 1 · verdict\nchanges: nits\n- \[minor\] rename/);
  assert.match(snap.boards.WP01, /Acceptor · attempt 1 · acceptance/);
  assert.ok(snap.messages.some((m) => m.packageId === "WP02" && m.body.startsWith("handoff_to_review")));
  assert.ok(snap.messages.some((m) => m.from.role === "reviewer" && m.body.startsWith("review_verdict")));
  assert.ok(snap.actions.some((a) => a.action === "finish_run"));
  assert.ok(readFileSync(paths.report, "utf8").includes("all merged"));

  await h.stop();
  assert.equal(loadSnapshot(paths).run.status, "finished");
  assert.ok(!existsSync(paths.pid));
  assert.ok(host.calls.some((c) => c.method === "ensureGroup" && c.args[0] === "Factory · 001-sample"));
});
