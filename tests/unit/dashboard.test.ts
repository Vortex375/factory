import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSnapshot, startDashboard } from "../../src/core/dashboard.ts";
import { runPaths, saveState, appendAction, createBoard } from "../../src/core/store.ts";
import type { Agent, Run, SupervisorAction, WorkPackage } from "../../src/core/types.ts";

const ag = (id: string, role: Agent["role"], state: Agent["state"]) =>
  ({ id, role, state, title: id, link: "http://t3/" + id, lastActivityAt: "t", packageId: "WP01", attempt: 1 }) as Agent;
const wp = (id: string, state: WorkPackage["state"], dependsOn: string[] = []) =>
  ({ id, title: id, state, dependsOn, taskIds: ["T1", "T9"], attempts: state === "planned" ? [] : [{ n: 1, phase: "reviewing", reviewCycles: 2, acceptanceRejections: 1 }] }) as unknown as WorkPackage;
const run = {
  id: "001-x", status: "running", baseBranch: "main", startedAt: "s", tasks: [{ id: "T1", done: true, text: "do" }],
  packages: [wp("WP01", "in_progress"), wp("WP02", "planned", ["WP01"]), wp("WP03", "planned")],
  agents: [ag("a", "implementor", "working"), ag("b", "reviewer", "idle"), ag("c", "reviewer", "terminated")],
} as unknown as Run;
const act = (i: number): SupervisorAction => ({ at: String(i), action: "x", reason: "r" });

test("snapshot shape, counts, ordering, limit", () => {
  const s = buildSnapshot(run, Array.from({ length: 250 }, (_, i) => act(i)));
  assert.equal(s.counts.activePackages, 1);
  assert.deepEqual(s.counts.agentsByRole, { supervisor: 0, implementor: 1, reviewer: 1, acceptor: 0, featureReviewer: 0 });
  assert.deepEqual(s.agents.map((a) => a.id), ["a", "b"]);
  assert.deepEqual(s.packages.map((p) => p.ready), [false, false, true]);
  assert.deepEqual(s.packages[0].tasks, [{ id: "T1", done: true, text: "do" }]);
  assert.equal(s.packages[0].reviewCycles, 2);
  assert.equal(s.packages[2].phase, undefined);
  assert.equal(s.actions.length, 200);
  assert.equal(s.actions[0].at, "249");
  assert.equal(s.actions[199].at, "50");
});

test("server: loopback only, snapshot, SSE on connect and after change, board validation", async () => {
  const p = runPaths(mkdtempSync(join(tmpdir(), "dash-")), "001-x");
  saveState(p, run);
  createBoard(p, "WP01", "T", "brief");
  const d = await startDashboard({ paths: p, port: 0, getRun: () => run });
  try {
    assert.match(d.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.match(await (await fetch(d.url)).text(), /<html/);
    assert.equal((await (await fetch(d.url + "api/snapshot")).json()).run.id, "001-x");
    const b = await fetch(d.url + "api/boards/WP01");
    assert.match(b.headers.get("content-type")!, /text\/markdown/);
    assert.match(await b.text(), /brief/);
    assert.equal((await fetch(d.url + "api/boards/WP99")).status, 404);
    createBoard(p, "FEATURE", "Feature review", "x");
    assert.equal((await fetch(d.url + "api/boards/FEATURE")).status, 200);
    assert.equal((await fetch(d.url + "api/boards/..%2Fstate.json")).status, 404);
    assert.equal((await fetch(d.url + "api/boards/WP01.md")).status, 404);

    const res = await fetch(d.url + "api/events");
    const reader = res.body!.getReader();
    let buf = "";
    const count = async (n: number) => {
      while ((buf.match(/event: snapshot/g) ?? []).length < n) buf += new TextDecoder().decode((await reader.read()).value);
    };
    await count(1);
    appendAction(p, act(1));
    await count(2);
    assert.match(buf, /"actions":\[\{"at":"1"/);
    await reader.cancel();
  } finally {
    await d.close();
  }
});

test("snapshot lists requirements with derived status, packages and the latest ledger entry", () => {
  const r = {
    ...run, requirements: [{ id: "FR-001", kind: "functional", text: "t" }, { id: "FR-002", kind: "functional", text: "u" }],
    packages: [{ ...wp("WP01", "merged"), requirementIds: ["FR-001"], attempts: [{ n: 1, outcome: "merged" }] }],
  } as unknown as Run;
  const ledger = [{ at: "a", requirementId: "FR-001", packageId: "WP01", attempt: 1, role: "acceptor", status: "not_verifiable", reason: "no browser" }] as any;
  const s = buildSnapshot(r, [], ledger);
  assert.deepEqual(s.requirements.map((x) => [x.id, x.status, x.packages]), [["FR-001", "not_verifiable", ["WP01"]], ["FR-002", "pending", []]]);
  assert.equal(s.requirements[0].latest?.reason, "no browser");
  assert.deepEqual(buildSnapshot(run, []).requirements, []);
});

test("snapshot carries the feature review rounds with their findings", () => {
  const r = { ...run, featureReviews: [{ round: 1, state: "done", summary: "s", worktreePath: "w", baseRange: "a..b", startedAt: "t", releaseNotes: [],
    findings: [{ id: "R1-F1", severity: "major", text: "x", locations: ["a.ts:1"], resolvedBy: { packageId: "WP04" } }] }] } as unknown as Run;
  assert.deepEqual(buildSnapshot(r, []).featureReviews, [{ round: 1, state: "done", summary: "s",
    findings: [{ id: "R1-F1", severity: "major", text: "x", locations: ["a.ts:1"], resolvedBy: { packageId: "WP04" } }] }]);
  assert.deepEqual(buildSnapshot(run, []).featureReviews, []);
});
