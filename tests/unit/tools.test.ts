import { test } from "node:test";
import assert from "node:assert/strict";
import { setupRun } from "../helpers/run-setup.ts";

test("dispatch: unknown thread, wrong role, bad params", async () => {
  const s = await setupRun();
  const r1: any = await s.call("implementor", "review_verdict", { verdict: "approve", summary: "x" });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /implementor cannot call review_verdict/);
  assert.ok(r1.allowedNext.includes("handoff_to_review"));
  assert.equal((await s.call("implementor", "nope") as any).ok, false);
  assert.match((await s.call("implementor", "handoff_to_review") as any).error, /missing required parameter summary/);
  assert.match((await s.call("implementor", "board_post", { kind: "x", text: "t" }) as any).error, /kind must be one of/);
  const r2: any = await s.call("implementor", "board_read");
  assert.equal(r2.ok, true);
  assert.equal(r2.brief, "do it");
  assert.equal((await s.call("implementor", "package_status") as any).phase, "implementing");
});

test("parameterless tools ignore invented arguments; others still reject unknown keys", async () => {
  const s = await setupRun();
  assert.equal((await s.call("implementor", "package_status", { verbose: "false" }) as any).ok, true);
  assert.match((await s.call("implementor", "board_post", { kind: "note", text: "t", bogus: 1 }) as any).error, /unknown parameter bogus/);
});

test("a failing follow-up effect does not fail an already-saved tool call", async () => {
  const s = await setupRun();
  s.router.applyEffects = async () => { throw new Error("Thread is already archived."); };
  const r: any = await s.call("implementor", "board_post", { kind: "note", text: "t" });
  assert.equal(r.ok, true);
});

test("dispatch: unknown thread is rejected", async () => {
  const s = await setupRun();
  const r: any = await s.dispatch("nope", "board_read");
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown or terminated agent/);
});

test("wrong phase is rejected with allowedNext and changes nothing", async () => {
  const s = await setupRun();
  s.commit({ "b.txt": "b" });
  assert.equal((await s.call("implementor", "handoff_to_review", { summary: "done" }) as any).ok, true);
  const before = JSON.stringify(s.state.run);
  const r: any = await s.call("implementor", "handoff_to_review", { summary: "again" });
  assert.equal(r.ok, false);
  assert.deepEqual(r.allowedNext.sort(), ["board_post", "board_read", "package_status"]);
  assert.equal(JSON.stringify(s.state.run), before);
});

test("board_post appends to the board and is logged", async () => {
  const s = await setupRun();
  await s.call("implementor", "board_post", { kind: "decision", text: "use sqlite" });
  assert.match(s.board(), /Implementor · attempt 1 · decision\nuse sqlite/);
  assert.ok(s.msgs().some((m) => m.kind === "note" && m.from.role === "implementor"));
});

test("handoff with a dirty worktree is rejected; clean one reaches the reviewer", async () => {
  const s = await setupRun();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${s.wt}/dirty.txt`, "wip");
  const r: any = await s.call("implementor", "handoff_to_review", { summary: "done" });
  assert.equal(r.ok, false);
  assert.match(r.error, /uncommitted/);
  assert.ok(r.allowedNext.includes("handoff_to_review"));
  assert.equal(s.att().phase, "implementing");
  assert.ok(!s.state.run.agents.some((a) => a.role === "reviewer"));
  s.commit({});
  assert.equal((await s.call("implementor", "handoff_to_review", { summary: "done" }) as any).ok, true);
  assert.equal(s.att().phase, "reviewing");
  assert.match(s.host.threads.get(s.idOf("reviewer"))!.messages[0], /done/);
});

test("review_verdict: changes needs findings; head recorded; cycle limit fails the attempt", async () => {
  const s = await setupRun({ maxReviewCycles: 2 });
  s.commit({ "b.txt": "b" });
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  const none: any = await s.call("reviewer", "review_verdict", { verdict: "changes", summary: "no" });
  assert.equal(none.ok, false);
  const bad: any = await s.call("reviewer", "review_verdict", { verdict: "changes", summary: "no", findings: [{ text: "x" }] });
  assert.equal(bad.ok, false);
  assert.equal(s.att().reviewCycles, 0);
  const f = [{ severity: "major", text: "bug", location: "a.ts:1" }];
  assert.equal((await s.call("reviewer", "review_verdict", { verdict: "changes", summary: "fix", findings: f }) as any).ok, true);
  assert.equal(s.att().phase, "implementing");
  assert.match(s.host.threads.get(s.idOf("implementor"))!.messages.at(-1)!, /\[major\] bug \(a\.ts:1\)/);
  s.commit({ "c.txt": "c" });
  await s.call("implementor", "handoff_to_review", { summary: "fixed" });
  await s.call("reviewer", "review_verdict", { verdict: "changes", summary: "still", findings: f });
  assert.equal(s.att().outcome, "failed");
  assert.equal(s.state.run.packages[0].state, "failed");
  assert.ok(s.msgs().some((m) => m.to.role === "supervisor" && /attempt 1 failed/.test(m.body)));
});

test("review approve records HEAD and sends to the acceptor", async () => {
  const s = await setupRun();
  await s.toAccepting();
  assert.equal(s.att().reviewedSha, (await import("../../src/core/git.ts")).headSha(s.wt));
  assert.equal(s.att().phase, "accepting");
  const rej: any = await s.call("acceptor", "complete_package", { summary: "s", evidence: "e", uiTesting: "not_applicable" });
  assert.match(rej.error, /notApplicableReason/);
});
