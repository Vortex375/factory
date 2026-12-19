// FR-004 / SC-008: the core is killed mid-run and restarted from state.json against the same (still alive) host.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "../../src/core/run.ts";
import type { RunHandle } from "../../src/core/run.ts";
import { runPaths } from "../../src/core/store.ts";
import type { Role } from "../../src/core/types.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import { commitFiles, createTempRepo, git } from "../helpers/git.ts";

const fixture = join(import.meta.dirname, "..", "fixtures", "sample-001");

async function boot() {
  const stage = mkdtempSync(join(tmpdir(), "factory-stage-"));
  mkdirSync(join(stage, "specs", "001-sample"), { recursive: true });
  cpSync(fixture, join(stage, "specs", "001-sample"), { recursive: true });
  const repo = createTempRepo({ fixtureDir: stage });
  const host = new FakeHost();
  const bindingsDir = join(stage, "bindings");
  const start = () => startRun({ repoRoot: repo, featureDir: "specs/001-sample", overrides: { defaultModel: "m", dashboardPort: 0 }, host, bindingsDir });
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
  const live = (h: RunHandle, role: Role, wp?: string) => h.state.run.agents.filter((a) => a.role === role && a.packageId === wp && a.state !== "terminated");
  /** Plan two packages, merge WP01 through the real pipeline, leave WP02 implementing. */
  async function midRun() {
    const h = await start();
    const sup = h.state.run.supervisorAgentId!;
    const s = async (name: string, params: Record<string, unknown>) => { const r = await call(sup, name, { reason: "test", ...params }); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
    await s("plan_packages", { packages: [
      { id: "WP01", title: "Core", brief: "b", taskIds: ["T001", "T002", "T003"], dependsOn: [], groupingReason: "r" },
      { id: "WP02", title: "Page", brief: "b", taskIds: ["T004", "T005", "T006", "T007", "T008"], dependsOn: [], groupingReason: "r" },
    ] });
    for (const id of ["WP01", "WP02"]) await s("start_attempt", { packageId: id, mode: "fresh" });
    const wt = h.state.run.packages[0].attempts[0].worktreePath;
    commitFiles(wt, { "a.txt": "v1\n" }, "WP01 work");
    assert.equal((await call(live(h, "implementor", "WP01")[0].id, "handoff_to_review", { summary: "done" })).ok, true);
    assert.equal((await call(live(h, "reviewer", "WP01")[0].id, "review_verdict", { verdict: "approve", summary: "ok" })).ok, true);
    const acc = live(h, "acceptor", "WP01")[0].id;
    assert.equal((await call(acc, "sync_with_base")).ok, true);
    const r = await call(acc, "complete_package", { summary: "ok", evidence: "ran node --test: pass", uiTesting: "not_applicable", notApplicableReason: "library" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(h.state.run.packages[0].state, "merged");
    return { h, sup, wp2impl: live(h, "implementor", "WP02")[0].id };
  }
  return { host, start, call, live, midRun, paths, bindingsDir, repo };
}

test("resume re-adopts live threads, terminates dead ones, keeps merged work and wakes the live supervisor", async (t) => {
  const b = await boot();
  const { h, sup, wp2impl } = await b.midRun();
  await h.abandon(); // core killed: no stop(), state.json and threads stay
  b.host.setStatus(wp2impl, { alive: false }); // the implementor died meanwhile
  const threads = b.host.threads.size;

  const h2 = await b.start();
  t.after(() => h2.stop());
  const run = h2.state.run;
  assert.equal(run.supervisorAgentId, sup); // adopted, not relaunched
  assert.equal(b.host.threads.size, threads);
  assert.ok(existsSync(join(b.bindingsDir, `${sup}.json`)));
  assert.equal(run.packages[0].state, "merged"); // SC-008: not redone
  assert.equal(run.packages[0].attempts.length, 1);
  const dead = run.agents.find((a) => a.id === wp2impl)!;
  assert.equal(dead.state, "terminated");
  assert.equal(dead.endReason, "core restart");
  assert.equal(run.status, "running");
  const msg = b.host.threads.get(sup)!.messages.at(-1)!;
  assert.match(msg, /core restarted/);
  assert.match(msg, new RegExp(`Terminated \\(thread gone\\): implementor ${wp2impl}`));

  // the supervisor recovers the lost phase holder on the same attempt
  const r = await b.call(sup, "replace_agent", { reason: "test", agentId: wp2impl, guidance: "continue in the worktree" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const [fresh] = b.live(h2, "implementor", "WP02");
  assert.equal(fresh.attempt, 1);
  assert.match(b.host.threads.get(fresh.id)!.messages[0], /continue in the worktree/);
});

test("resume launches a fresh supervisor only when the old one is gone", async (t) => {
  const b = await boot();
  const { h, sup } = await b.midRun();
  await h.abandon();
  b.host.setStatus(sup, { alive: false });
  const h2 = await b.start();
  t.after(() => h2.stop());
  const sups = h2.state.run.agents.filter((a) => a.role === "supervisor" && a.state !== "terminated");
  assert.equal(sups.length, 1);
  assert.notEqual(sups[0].id, sup);
  assert.equal(h2.state.run.supervisorAgentId, sups[0].id);
  const first = b.host.threads.get(sups[0].id)!.messages[0];
  assert.match(first, /core restarted/);
  assert.match(first, /Packages are already planned/);
});

test("resume keeps an interrupted run's agent flaggable instead of marking it idle", async (t) => {
  const b = await boot();
  const { h, sup, wp2impl } = await b.midRun();
  await h.abandon();
  b.host.setStatus(wp2impl, { running: false, interrupted: true }); // its turn was killed while the core was down
  const h2 = await b.start();
  t.after(() => h2.stop());
  assert.equal(h2.state.run.agents.find((a) => a.id === wp2impl)!.state, "working");
  assert.match(b.host.threads.get(sup)!.messages.at(-1)!, new RegExp(`${wp2impl} \\(WP02\\) \\[run interrupted\\]`));
});

test("a branch named 'factory' stops the run before anything starts, with the fix in the message", async () => {
  const b = await boot();
  git(b.repo, "branch", "factory");
  await assert.rejects(b.start(), /branch 'factory' exists.*git branch -m factory/s);
  assert.equal(b.host.calls.length, 0);
  assert.equal(existsSync(b.paths.state), false);
});
