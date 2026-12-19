import { test } from "node:test";
import assert from "node:assert/strict";
import { buildStatusReport, createPoller, createWatchdog } from "../../src/core/watchdog.ts";
import { readJsonl } from "../../src/core/store.ts";
import { commitFiles } from "../helpers/git.ts";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";
import { createFakeClock } from "../helpers/clock.ts";
import { FakeHost } from "../helpers/fake-host.ts";
import type { Agent, Run } from "../../src/core/types.ts";

async function setup() {
  const host = new FakeHost();
  const mk = async (title: string, state: Agent["state"] = "working") => {
    const { threadId } = await host.launch({ projectId: "p", groupId: "g", title, model: "m" });
    return { id: threadId, title, state } as Agent;
  };
  const agents = [await mk("Supervisor"), await mk("WP01 - Implementor"), await mk("WP01 - Reviewer", "terminated")];
  const state = { run: { agents } as Run };
  return { host, agents, state, clock: createFakeClock(0) };
}

test("title drift is re-applied; terminated agents are skipped", async () => {
  const { host, agents, state, clock } = await setup();
  host.setStatus(agents[0].id, { title: "renamed by pi" });
  host.setStatus(agents[2].id, { title: "x" });
  await createPoller({ state, host, clock }).tick();
  assert.equal(host.threads.get(agents[0].id)!.title, "Supervisor");
  assert.equal(host.threads.get(agents[2].id)!.title, "x");
  assert.equal(host.calls.filter((c) => c.method === "rename").length, 1);
});

test("HostUnavailable is tolerated; interval drives ticks", async () => {
  const { host, agents, state, clock } = await setup();
  const p = createPoller({ state, host, clock, intervalMs: 1000 });
  host.unavailable = true;
  await p.tick();
  host.unavailable = false;
  host.setStatus(agents[1].id, { title: "drift" });
  p.start();
  clock.advance(1000);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(host.threads.get(agents[1].id)!.title, "WP01 - Implementor");
  p.stop();
  const n = host.calls.length;
  clock.advance(5000);
  assert.equal(host.calls.length, n);
});

test("onCrash is called for a dead thread", async () => {
  const { host, agents, state, clock } = await setup();
  host.setStatus(agents[1].id, { alive: false, error: "boom" });
  const seen: string[] = [];
  await createPoller({ state, host, clock, onCrash: (a, s) => { seen.push(`${a.id}:${s.error}`); } }).tick();
  assert.deepEqual(seen, [`${agents[1].id}:boom`]);
});

test("an interrupted run of a working agent counts as a crash; an idle one does not", async () => {
  const { host, agents, state, clock } = await setup();
  agents[0].state = "idle";
  host.setStatus(agents[0].id, { running: false, interrupted: true });
  host.setStatus(agents[1].id, { running: false, interrupted: true });
  const seen: string[] = [];
  await createPoller({ state, host, clock, onCrash: (a) => { seen.push(a.id); } }).tick();
  assert.deepEqual(seen, [agents[1].id]);
});

async function wdSetup() {
  const s = await setupSupervisor();
  assert.equal((await s.plan([s.wp("WP01", ["T001", "T002", "T003"])])).ok, true);
  assert.equal((await s.call("start_attempt", { packageId: "WP01", mode: "fresh" })).ok, true);
  const wd = createWatchdog({ state: s.state, paths: s.paths, clock: s.clock, router: s.router, life: s.life });
  const agent = (role: string) => s.state.run.agents.find((a) => a.role === role && a.state !== "terminated")!;
  const supMsgs = () => s.host.threads.get(s.sup)!.messages;
  const actions = () => readJsonl<{ action: string; agentId?: string }>(s.paths.actions).filter((a) => a.action.startsWith("core."));
  return { ...s, wd, agent, supMsgs, actions };
}
const MIN = 60000;

test("only the phase holder is stuck, after the threshold, once; waiting agents are never flagged", async () => {
  const s = await wdSetup();
  const impl = s.agent("implementor").id;
  commitFiles(s.state.run.packages[0].attempts[0].worktreePath, { "x.txt": "1\n" }, "work");
  assert.equal((await s.dispatch(impl, "handoff_to_review", { summary: "done" })).ok, true);
  const rev = s.agent("reviewer").id; // holds the phase now; the implementor waits
  s.state.run = { ...s.state.run, agents: s.state.run.agents.map((a) => (a.id === rev ? { ...a, state: "working" as const } : a)) };
  s.clock.advance(9 * MIN);
  await s.wd.check();
  assert.equal(s.agent("reviewer").state, "working");
  s.clock.advance(2 * MIN);
  await s.wd.check();
  assert.equal(s.agent("reviewer").state, "stuck");
  assert.notEqual(s.agent("implementor").state, "stuck");
  assert.deepEqual(s.actions().filter((a) => a.action === "core.stuck").map((a) => a.agentId), [rev]);
  const n = s.supMsgs().length;
  await s.wd.check();
  assert.equal(s.actions().filter((a) => a.action === "core.stuck").length, 1);
  assert.equal(s.supMsgs().length, n);
  const report = buildStatusReport(s.state.run, new Date(s.clock.now()).toISOString());
  assert.ok(report.anomalies.some((x) => x.includes(rev) && x.includes("stuck")));
});

test("an idle phase holder is stuck too; recent message counts as activity", async () => {
  const s = await wdSetup();
  const id = s.agent("implementor").id;
  s.state.run = { ...s.state.run, agents: s.state.run.agents.map((a) => (a.id === id ? { ...a, state: "idle" as const } : a)) };
  s.clock.advance(11 * MIN);
  s.state.run = { ...s.state.run, agents: s.state.run.agents.map((a) => (a.id === id ? { ...a, lastMessageAt: new Date(s.clock.now() - MIN).toISOString() } : a)) };
  await s.wd.check();
  assert.equal(s.agent("implementor").state, "idle");
  s.clock.advance(10 * MIN);
  await s.wd.check();
  assert.equal(s.agent("implementor").state, "stuck");
});

test("a dead thread without session_shutdown is a crash and wakes the supervisor once", async () => {
  const s = await wdSetup();
  const a = s.agent("implementor");
  await s.wd.onCrash(a, { alive: false, running: false, title: a.title, error: "boom" });
  assert.equal(s.agent("implementor").state, "crashed");
  assert.match(s.supMsgs().at(-1)!, /crashed/);
  const n = s.supMsgs().length;
  await s.wd.onCrash(s.agent("implementor"), { alive: false, running: false, title: a.title });
  assert.equal(s.supMsgs().length, n);
  assert.ok(buildStatusReport(s.state.run, "1970-01-01T00:00:00.000Z").anomalies.some((x) => x.includes("crashed")));
});

test("a dead thread after session_shutdown is an expected end, not a crash", async () => {
  const s = await wdSetup();
  const a = s.agent("implementor");
  s.state.run = { ...s.state.run, agents: s.state.run.agents.map((x) => (x.id === a.id ? { ...x, endReason: "session_shutdown" } : x)) };
  const n = s.supMsgs().length;
  await s.wd.onCrash(s.state.run.agents.find((x) => x.id === a.id)!, { alive: false, running: false, title: a.title });
  assert.equal(s.state.run.agents.find((x) => x.id === a.id)!.state, "terminated");
  assert.equal(s.supMsgs().length, n);
});

test("an agent being terminated by the core is not reported as crashed while T3 stops its thread", async () => {
  const s = await wdSetup();
  const a = s.agent("implementor");
  s.host.onTerminate = async (id) => { await s.wd.onCrash(a, await s.host.status(id)); };
  await s.router.terminate(a.id, "terminated by core");
  assert.equal(s.state.run.agents.find((x) => x.id === a.id)!.state, "terminated");
  assert.ok(!s.actions().some((x) => x.action === "core.crashed"));
});
