import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Effect } from "../../src/core/machine.ts";
import { createRouter } from "../../src/core/router.ts";
import { createBoard, readBoard, readJsonl, runPaths } from "../../src/core/store.ts";
import type { Message, Run } from "../../src/core/types.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import { createFakeClock } from "../helpers/clock.ts";

function setup(attempt = 2) {
  const root = mkdtempSync(join(tmpdir(), "router-"));
  const paths = runPaths(root, "r");
  const run: Run = {
    id: "r", featureDir: "f", repoRoot: root, baseBranch: "main", baseShaAtStart: "s", status: "running",
    config: { defaultModel: "m", models: { reviewer: "mr" }, maxParallelPackages: 3, supervisorIntervalMinutes: 5, stuckThresholdMinutes: 10,
      maxReviewCycles: 3, maxAcceptanceRejections: 3, maxAttempts: 3, maxFeatureReviewRounds: 2, dashboardPort: 1, t3: { providerInstance: "p", endpoint: "e", tokenFile: "t" } },
    startedAt: "x", t3: { projectId: "P", groupId: "G", providerInstance: "p" }, tasks: [], pendingDeliveries: [], agents: [],
    packages: [{ id: "WP01", title: "Login", brief: "", amendments: [], taskIds: [], dependsOn: [], groupingReason: "", state: "in_progress",
      attempts: Array.from({ length: attempt }, (_, i) => ({ n: i + 1, mode: "fresh" as const, worktreePath: `/w${i + 1}`, branch: "b", baseShaAtStart: "s",
        phase: "implementing" as const, reviewCycles: 0, acceptanceRejections: 0, openFindings: [], outcome: i + 1 === attempt ? "active" as const : "failed" as const, agents: {} })) }],
  };
  const host = new FakeHost();
  const state = { run };
  const bindingsDir = join(root, "bindings");
  const router = createRouter({ host, paths, state, clock: createFakeClock(0), bindingsDir });
  const msgs = () => readJsonl<Message>(paths.messages);
  return { host, state, router, msgs, bindingsDir, paths };
}
const d = { from: { role: "core" as const }, toRole: "reviewer" as const, packageId: "WP01", kind: "handoff" as const, body: "please review" };

test("router: spawn on demand, then reuse", async () => {
  const { host, state, router, msgs, bindingsDir } = setup();
  const m1 = await router.deliver(d);
  assert.equal(m1.delivery, "spawned");
  const launch = host.calls.find((c) => c.method === "launch")!.args[0] as any;
  assert.deepEqual([launch.title, launch.model, launch.worktreePath, launch.groupId, launch.projectId], ["WP01 - Reviewer (attempt 2)", "mr", "/w2", "G", "P"]);
  assert.match(host.threads.get("t1")!.messages[0], /^You are the Reviewer for WP01.*\n\nplease review$/s);
  assert.equal(state.run.packages[0].attempts[1].agents.reviewer, "t1");
  assert.ok(existsSync(join(bindingsDir, "t1.json")));
  const m2 = await router.deliver({ ...d, body: "again" });
  assert.equal(m2.delivery, "delivered");
  assert.equal(host.calls.filter((c) => c.method === "launch").length, 1);
  assert.equal(host.threads.get("t1")!.messages[1], "again");
  assert.deepEqual(msgs().map((m) => [m.delivery, m.to.agentId, m.attempt]), [["spawned", "t1", 2], ["delivered", "t1", 2]]);
});

test("router: rejects terminated agent and inactive attempt", async () => {
  const { host, state, router, msgs } = setup(1);
  await router.deliver(d);
  state.run.agents[0].state = "terminated";
  const m = await router.deliver(d);
  assert.equal(m.delivery, "rejected");
  assert.equal(host.threads.get("t1")!.messages.length, 1);
  state.run.packages[0].attempts[0].outcome = "failed";
  assert.equal((await router.deliver({ ...d, toRole: "acceptor" })).delivery, "rejected");
  assert.equal(msgs().length, 3);
});

test("router: HostUnavailable queues", async () => {
  const { host, state, router, msgs } = setup();
  host.unavailable = true;
  const m = await router.deliver(d);
  assert.equal(m.delivery, "queued_host");
  assert.equal(state.run.pendingDeliveries.length, 1);
  assert.equal(msgs()[0].delivery, "queued_host");
});

test("router: applyEffects", async () => {
  const { host, state, router, msgs, bindingsDir, paths } = setup(1);
  createBoard(paths, "WP01", "Login", "brief");
  await router.deliver(d);
  await router.applyEffects([
    { type: "route", packageId: "WP01", toRole: "implementor", kind: "findings", body: "fix" },
    { type: "board", packageId: "WP01", entry: { at: "t", author: "reviewer", kind: "note", body: "hi" } },
    { type: "wakeSupervisor", reason: "WP01 merged" },
    { type: "terminateAgents", agentIds: ["t1"] },
  ] as Effect[]);
  assert.equal(host.threads.get("t1")!.alive, false);
  assert.equal(state.run.agents.find((a) => a.id === "t1")!.state, "terminated");
  assert.equal(state.run.packages[0].attempts[0].agents.reviewer, undefined);
  assert.ok(!existsSync(join(bindingsDir, "t1.json")));
  const sup = msgs().find((m) => m.to.role === "supervisor")!;
  assert.deepEqual([sup.kind, sup.delivery, state.run.supervisorAgentId], ["event", "spawned", "t3"]);
  assert.ok(msgs().some((m) => m.to.role === "implementor" && m.delivery === "spawned"));
  assert.match(readBoard(paths, "WP01"), /Reviewer · note\nhi/);
});
