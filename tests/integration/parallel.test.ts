// US3: parallel packages, dependency blocking, capacity limit, unused-capacity anomaly and the supervisor timer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";

test("capacity and dependencies are enforced with allowedNext", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 2 });
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"], ["WP01", "WP02"])]);
  assert.equal(((await s.call("start_attempt", { packageId: "WP01", mode: "fresh" })) as any).ok, true);
  assert.equal(((await s.call("start_attempt", { packageId: "WP02", mode: "fresh" })) as any).ok, true);
  assert.deepEqual(s.state.run.packages.map((p) => p.state), ["in_progress", "in_progress", "planned"]);

  const blocked: any = await s.call("start_attempt", { packageId: "WP03", mode: "fresh" });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /not ready/);
  assert.ok(blocked.allowedNext.length);

  // WP01 merges: WP03 is still blocked by WP02
  s.state.run.packages[0].state = "merged";
  assert.match(((await s.call("start_attempt", { packageId: "WP03", mode: "fresh" })) as any).error, /not ready/);
  // both merged: WP03 is ready
  s.state.run.packages[1].state = "merged";
  assert.equal(((await s.call("start_attempt", { packageId: "WP03", mode: "fresh" })) as any).ok, true);
});

test("a third start_attempt at capacity is rejected", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 2 });
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"])]);
  for (const id of ["WP01", "WP02"]) await s.call("start_attempt", { packageId: id, mode: "fresh" });
  const r: any = await s.call("start_attempt", { packageId: "WP03", mode: "fresh" });
  assert.equal(r.ok, false);
  assert.match(r.error, /capacity reached/);
  assert.equal(s.state.run.packages[2].state, "planned");
});

test("timer ticks wake the supervisor with an unused-capacity anomaly until a decision is logged; wakes coalesce", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 2 });
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"])]);
  await s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  s.life.startTimer();
  const msgs = () => s.host.threads.get(s.sup)!.messages;
  const before = msgs().length;

  s.clock.advance(5 * 60000);
  await new Promise((r) => setImmediate(r));
  assert.equal(msgs().length, before + 1);
  assert.match(msgs().at(-1)!, /Periodic status report[\s\S]*unused capacity: 1 free slot\(s\), ready: WP02, WP03/);

  s.clock.advance(5 * 60000); // supervisor has not acted: coalesced
  await new Promise((r) => setImmediate(r));
  assert.equal(msgs().length, before + 1);

  s.clock.advance(1000);
  await s.call("log_decision", { text: "holding WP02 for budget" }); // supervisor activity clears the pending wake
  const rep: any = await s.call("status_report");
  assert.deepEqual(rep.anomalies, []);
  assert.deepEqual(rep.ready, ["WP02", "WP03"]);

  s.clock.advance(5 * 60000);
  await new Promise((r) => setImmediate(r));
  assert.equal(msgs().length, before + 2);
  assert.match(msgs().at(-1)!, /unused capacity/); // new report, no decision since the last one
  s.life.stopTimer();
  s.clock.advance(10 * 60000);
  assert.equal(msgs().length, before + 2);
});

test("parallel start_attempts keep every launched agent when launches overlap", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 3 });
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"])]);
  s.host.launchDelayMs = 20;
  const rs: any[] = await Promise.all(["WP01", "WP02", "WP03"].map((id) => s.call("start_attempt", { packageId: id, mode: "fresh" })));
  assert.deepEqual(rs.map((r) => r.ok), [true, true, true]);
  assert.deepEqual(s.state.run.packages.map((p) => p.state), ["in_progress", "in_progress", "in_progress"]);
  for (const p of s.state.run.packages) {
    const id = p.attempts[0].agents.implementor;
    assert.ok(id, `${p.id} has no implementor`);
    assert.ok(s.state.run.agents.some((a) => a.id === id && a.packageId === p.id), `${p.id}'s implementor is not registered`);
  }
  assert.equal(s.host.threads.size, 4); // supervisor + 3 implementors, none orphaned
});

test("a thread that finishes launching after its attempt failed is archived, not registered", async () => {
  const s = await setupSupervisor({ maxParallelPackages: 2 });
  assert.equal(((await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"])])) as any).ok, true);
  s.host.launchDelayMs = 20;
  const start = s.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  for (let i = 0; !s.host.calls.some((c) => c.method === "launch" && (c.args[0] as any).title.startsWith("WP01")); i++) {
    assert.ok(i < 1000, "WP01's implementor was never launched");
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(((await s.call("fail_attempt", { packageId: "WP01", reason: "test" })) as any).ok, true);
  await start;
  const late = [...s.host.threads.entries()].find(([, t]) => t.title.startsWith("WP01"))!;
  assert.equal(late[1].archived, true);
  assert.ok(!s.state.run.agents.some((a) => a.id === late[0]));
});
