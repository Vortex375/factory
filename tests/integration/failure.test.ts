// US5: attempt failure, continue vs fresh, auto-park, parked dependents, finish with ended_parked.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { refSha } from "../../src/core/git.ts";
import type { Role } from "../../src/core/types.ts";
import { commitFiles } from "../helpers/git.ts";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";

async function setup() {
  const s = await setupSupervisor();
  await s.plan([s.wp("WP01", ["T001"]), s.wp("WP02", ["T002"]), s.wp("WP03", ["T003"], ["WP01"])]);
  const wp1 = () => s.state.run.packages[0];
  const att = () => wp1().attempts.at(-1)!;
  const agent = (role: Role) => s.state.run.agents.find((a) => a.role === role && a.packageId === "WP01" && a.attempt === att().n && a.state !== "terminated")!.id;
  const as = (role: Role, name: string, params: Record<string, unknown> = {}): Promise<any> => s.dispatch(agent(role), name, params);
  let k = 0;
  const handoff = async () => { commitFiles(att().worktreePath, { [`f${++k}.txt`]: "x\n" }); return as("implementor", "handoff_to_review", { summary: "done" }); };
  const major = [{ severity: "major", text: "broken" }];
  const supMsgs = () => s.host.threads.get(s.sup)!.messages;
  return { ...s, wp1, att, as, handoff, major, supMsgs };
}

test("a major finding at the review limit fails the attempt, stops its agents and wakes the supervisor with the findings", async () => {
  const t = await setup();
  await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  for (let i = 0; i < 3; i++) {
    await t.handoff();
    assert.equal((await t.as("reviewer", "review_verdict", { verdict: "changes", summary: "no", findings: t.major })).ok, true);
  }
  const a = t.wp1().attempts[0];
  assert.equal(t.wp1().state, "failed");
  assert.equal(a.outcome, "failed");
  assert.match(a.failureReason!, /review cycle limit/);
  assert.ok(t.state.run.agents.filter((x) => x.packageId === "WP01").every((x) => x.state === "terminated"));
  assert.match(t.supMsgs().at(-1)!, /WP01 attempt 1 failed[\s\S]*Open findings:\n- \[major\] broken/);
});

test("the acceptance-rejection limit fails the attempt", async () => {
  const t = await setup();
  await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  for (let i = 0; i < 3; i++) {
    await t.handoff();
    await t.as("reviewer", "review_verdict", { verdict: "approve", summary: "ok" });
    await t.as("acceptor", "acceptance_verdict", { verdict: "reject", summary: "no", findings: [{ text: "wrong" }] });
  }
  assert.equal(t.wp1().state, "failed");
  assert.match(t.att().failureReason!, /acceptance rejection limit/);
});

test("continue reuses worktree and branch, fresh makes a new worktree and keeps the old branch; agents are never reused; auto-park; dependents never start", async () => {
  const t = await setup();
  await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const a1 = t.att();
  const impl1 = t.state.run.agents.find((a) => a.role === "implementor")!;
  assert.equal(((await t.call("fail_attempt", { packageId: "WP01", reason: "wrong approach" })) as any).ok, true);
  assert.equal(t.wp1().state, "failed");

  assert.equal(((await t.call("amend_brief", { packageId: "WP01", text: "use X, not Y" })) as any).ok, true);
  assert.equal(t.wp1().amendments[0].text, "use X, not Y");
  assert.match((await import("node:fs")).readFileSync(t.paths.board("WP01"), "utf8"), /use X, not Y/);

  await t.call("start_attempt", { packageId: "WP01", mode: "continue", guidance: "keep the code" });
  const a2 = t.att();
  assert.equal(a2.n, 2);
  assert.equal(a2.worktreePath, a1.worktreePath);
  assert.equal(a2.branch, a1.branch);
  const impl2 = t.state.run.agents.find((a) => a.role === "implementor" && a.attempt === 2)!;
  assert.notEqual(impl2.id, impl1.id);
  assert.equal(impl2.title, "WP01 - Implementor (attempt 2)");

  await t.call("fail_attempt", { packageId: "WP01", reason: "again" });
  await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const a3 = t.att();
  assert.notEqual(a3.worktreePath, a1.worktreePath);
  assert.ok(existsSync(a3.worktreePath) && existsSync(a1.worktreePath));
  assert.ok(refSha(t.repo, a1.branch));

  // third failure hits maxAttempts: auto-park, no more attempts
  await t.call("fail_attempt", { packageId: "WP01", reason: "still wrong" });
  assert.equal(t.wp1().state, "parked");
  assert.match(t.supMsgs().at(-1)!, /auto-parked/);
  const again: any = await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  assert.equal(again.ok, false);
  const dep: any = await t.call("start_attempt", { packageId: "WP03", mode: "fresh" });
  assert.match(dep.error, /not ready/);
  assert.deepEqual(((await t.call("status_report")) as any).ready, ["WP02"]);
});

test("park_package only from failed; finish_run ends parked when nothing can move", async () => {
  const t = await setup();
  await t.call("start_attempt", { packageId: "WP01", mode: "fresh" });
  const early: any = await t.call("park_package", { packageId: "WP01", writeup: "w" });
  assert.equal(early.ok, false);
  await t.call("fail_attempt", { packageId: "WP01", reason: "contradictory criteria" });
  assert.match(((await t.call("finish_run", { report: "r" })) as any).error, /can still move/); // failed counts as retryable
  assert.equal(((await t.call("park_package", { packageId: "WP01", writeup: "criteria 1 and 2 contradict" })) as any).ok, true);
  assert.equal(t.wp1().parkedWriteup, "criteria 1 and 2 contradict");
  t.state.run.packages[1].state = "merged"; // WP02 done; WP03 is blocked by the parked WP01
  const r: any = await t.call("finish_run", { report: "# parked" });
  assert.equal(r.ok, true);
  assert.equal(r.status, "ended_parked");
  assert.equal(t.state.run.status, "ended_parked");
});
