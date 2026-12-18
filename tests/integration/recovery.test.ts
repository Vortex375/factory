// US4 recovery on FakeHost: replace_agent, supervisor self-recovery, host outage with queued deliveries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readJsonl } from "../../src/core/store.ts";
import { createWatchdog } from "../../src/core/watchdog.ts";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";

const MIN = 60000;
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

async function setup() {
  const s = await setupSupervisor();
  assert.equal((await s.plan([s.wp("WP01", ["T001", "T002", "T003"])])).ok, true);
  assert.equal((await s.call("start_attempt", { packageId: "WP01", mode: "fresh" })).ok, true);
  const wd = createWatchdog({ state: s.state, paths: s.paths, clock: s.clock, router: s.router, life: s.life });
  const live = (role: string) => s.state.run.agents.filter((a) => a.role === role && a.state !== "terminated");
  return { ...s, wd, live };
}

test("replace_agent terminates and relaunches the same role on the same attempt with board, brief and guidance", async () => {
  const s = await setup();
  const old = s.live("implementor")[0];
  const r = await s.call("replace_agent", { agentId: old.id, guidance: "use the parser in lib/" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const [fresh] = s.live("implementor");
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.attempt, 1);
  assert.equal(fresh.packageId, "WP01");
  const oldNow = s.state.run.agents.find((a) => a.id === old.id)!;
  assert.equal(oldNow.state, "terminated");
  assert.equal(oldNow.replacedBy, fresh.id);
  assert.ok(oldNow.endReason);
  assert.equal(s.state.run.packages[0].attempts[0].agents.implementor, fresh.id);
  const first = s.host.threads.get(fresh.id)!.messages[0];
  assert.match(first, /brief WP01/);
  assert.match(first, /## Board/);
  assert.match(first, /use the parser in lib\//);
  // a dead agent's slot can be revived the same way, and the supervisor itself cannot be replaced by tool
  assert.equal((await s.call("replace_agent", { agentId: s.sup, guidance: "x" })).ok, false);
});

test("a stuck supervisor is replaced by the core; exactly one supervisor stays live", async () => {
  const s = await setup();
  await s.life.wake("something happened");
  s.clock.advance(11 * MIN);
  await s.wd.check();
  const sups = s.live("supervisor");
  assert.equal(sups.length, 1);
  assert.notEqual(sups[0].id, s.sup);
  assert.equal(s.state.run.supervisorAgentId, sups[0].id);
  assert.equal(s.state.run.agents.find((a) => a.id === s.sup)!.replacedBy, sups[0].id);
  assert.match(s.host.threads.get(sups[0].id)!.messages[0], /State summary/);
  assert.ok(readJsonl<{ action: string }>(s.paths.actions).some((a) => a.action === "core.replace_supervisor"));
  // a crashed supervisor is replaced too
  const cur = sups[0];
  await s.wd.onCrash(cur, { alive: false, running: false, title: cur.title });
  assert.equal(s.live("supervisor").length, 1);
  assert.notEqual(s.live("supervisor")[0].id, cur.id);
});

test("HostUnavailable pauses the run, queues in order, retries with backoff and resumes", async () => {
  const s = await setup();
  const impl = s.live("implementor")[0].id;
  const sends = () => s.host.calls.filter((c) => c.method === "send").length;
  const tick = async (ms: number) => { s.clock.advance(ms); await settle(); };

  s.host.unavailable = true;
  for (const m of ["one", "two"]) assert.equal(((await s.call("nudge_agent", { agentId: impl, message: m })) as any).delivery, "queued_host");
  assert.equal(s.state.run.status, "paused_host");
  assert.deepEqual(s.state.run.pendingDeliveries.map((m) => m.body), ["one", "two"]);
  assert.equal(await s.life.tick(), undefined); // timer ticks skip while paused

  const base = sends();
  await tick(1000); // first retry fails, next in 2 s
  assert.equal(sends(), base + 1);
  await tick(1999);
  assert.equal(sends(), base + 1);
  await tick(1);
  assert.equal(sends(), base + 2);
  assert.equal(s.state.run.status, "paused_host");
  assert.deepEqual(s.state.run.pendingDeliveries.map((m) => m.body), ["one", "two"]);

  s.host.unavailable = false;
  await tick(4000);
  assert.equal(s.state.run.status, "running");
  assert.equal(s.state.run.pendingDeliveries.length, 0);
  assert.deepEqual(s.host.threads.get(impl)!.messages.slice(-2), ["one", "two"]);
  const acts = readJsonl<{ action: string }>(s.paths.actions).map((a) => a.action);
  assert.ok(acts.includes("core.host_unavailable") && acts.includes("core.host_restored"));
});

test("backoff is capped at 60 s", async () => {
  const s = await setup();
  const impl = s.live("implementor")[0].id;
  s.host.unavailable = true;
  await s.call("nudge_agent", { agentId: impl, message: "x" });
  for (const d of [1000, 2000, 4000, 8000, 16000, 32000, 60000]) { s.clock.advance(d); await settle();  }
  const n = s.host.calls.filter((c) => c.method === "send").length;
  s.clock.advance(59999); await settle();
  assert.equal(s.host.calls.filter((c) => c.method === "send").length, n);
  s.clock.advance(1); await settle();
  assert.equal(s.host.calls.filter((c) => c.method === "send").length, n + 1);
});

test("read_transcript proxies the host; nudge_agent delivers", async () => {
  const s = await setup();
  const impl = s.live("implementor")[0].id;
  assert.equal((await s.call("nudge_agent", { agentId: impl, message: "continue" })).ok, true);
  const r = (await s.call("read_transcript", { agentId: impl, view: "messages" })) as any;
  assert.equal(r.ok, true);
  assert.equal(r.entries.at(-1), "continue");
});
