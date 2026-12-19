import { test } from "node:test";
import assert from "node:assert/strict";
import { readJsonl, runPaths } from "../../src/core/store.ts";
import { setupRun } from "../helpers/run-setup.ts";
import { allDone } from "../helpers/ledger.ts";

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
  assert.deepEqual(r.allowedNext.sort(), ["board_post", "board_read", "package_status", "request_decision"]);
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
  const rej: any = await s.call("acceptor", "complete_package", { summary: "s", evidence: "e", uiTesting: "not_applicable", tasks: allDone(s.state.run, "WP01") });
  assert.match(rej.error, /notApplicableReason/);
});

const reqs = () => [{ id: "FR-001", kind: "functional" as const, text: "a" }, { id: "FR-002", kind: "functional" as const, text: "b" }];
const full = (status = "met") => [
  { id: "FR-001", status: "met", evidence: "ran the greeter, saw hello" },
  { id: "FR-002", status, ...(status === "met" ? { evidence: "ran it, saw goodbye" } : { reason: "because" }) },
];

test("review_verdict with requirements: incomplete report rejected untouched; not_met goes back; entries are logged", async () => {
  const s = await setupRun();
  s.state.run.requirements = reqs();
  s.state.run.packages[0].requirementIds = ["FR-001", "FR-002"];
  s.commit({ "b.txt": "b" });
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  const before = JSON.stringify(s.state.run);
  const miss: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok" });
  assert.equal(miss.ok, false);
  assert.match(miss.error, /missing.*FR-001.*FR-002/);
  assert.ok(miss.allowedNext.includes("review_verdict"));
  const part: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok", requirements: full().slice(0, 1) });
  assert.match(part.error, /missing.*FR-002/);
  assert.equal(JSON.stringify(s.state.run), before);
  assert.deepEqual(readJsonl(s.ledger), []);

  const nm: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok", requirements: full("not_met") });
  assert.equal(nm.ok, true, JSON.stringify(nm));
  assert.equal(s.att().phase, "implementing");
  assert.deepEqual(s.att().openFindings, [{ severity: "major", text: "[REQ FR-002] because" }]);
  const lines = readJsonl<any>(s.ledger);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => [l.requirementId, l.status, l.role, l.packageId, l.attempt]), [["FR-001", "met", "reviewer", "WP01", 1], ["FR-002", "not_met", "reviewer", "WP01", 1]]);
});

test("complete_package with requirements: incomplete or not_met is rejected before any merge; a full report merges and is logged", async () => {
  const s = await setupRun();
  s.state.run.requirements = reqs();
  s.state.run.packages[0].requirementIds = ["FR-001", "FR-002"];
  s.commit({ "b.txt": "b" });
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  assert.equal(((await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok", requirements: full() })) as any).ok, true);
  const head = JSON.stringify(s.state.run);
  const miss: any = await s.call("acceptor", "complete_package", { summary: "ok", evidence: "e", uiTesting: "performed", tasks: allDone(s.state.run, "WP01") });
  assert.match(miss.error, /missing/);
  const nm: any = await s.call("acceptor", "complete_package", { summary: "ok", evidence: "e", uiTesting: "performed", tasks: allDone(s.state.run, "WP01"), requirements: full("not_met") });
  assert.equal(nm.ok, false);
  assert.match(nm.error, /not met: FR-002/);
  assert.deepEqual(nm.allowedNext, ["acceptance_verdict", "request_decision"]);
  assert.equal(JSON.stringify(s.state.run), head);
  assert.equal(readJsonl(s.ledger).length, 2); // only the review entries
  const ok: any = await s.call("acceptor", "complete_package", { summary: "ok", evidence: "e", uiTesting: "performed", tasks: allDone(s.state.run, "WP01"), requirements: full("not_verifiable") });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(s.state.run.packages[0].state, "merged");
  const acc = readJsonl<any>(s.ledger).filter((l) => l.role === "acceptor");
  assert.deepEqual(acc.map((l) => [l.requirementId, l.status]), [["FR-001", "met"], ["FR-002", "not_verifiable"]]);
});

test("request_decision records an open Decision, posts to the board, logs and wakes the Supervisor; duplicates return the existing id", async () => {
  const s = await setupRun();
  const paths = runPaths(s.repo, "r");
  const r: any = await s.call("implementor", "request_decision", { question: "Which port?", context: "spec says nothing", options: ["80", "8080"], requirementIds: ["FR-001"] });
  assert.equal(r.ok, true);
  assert.equal(r.requestId, "D001");
  const d = s.state.run.decisions![0];
  assert.deepEqual([d.id, d.state, d.packageId, d.raisedBy?.role, d.options, d.requirementIds], ["D001", "open", "WP01", "implementor", ["80", "8080"], ["FR-001"]]);
  assert.match(s.board(), /Implementor · attempt 1 · decision\n[\s\S]*Which port\?/);
  const act = readJsonl<any>(paths.actions).find((a) => a.action === "core.decision_requested");
  assert.deepEqual(act.details, { decisionId: "D001", packageId: "WP01", role: "implementor" });
  assert.ok(s.msgs().some((m) => m.to.role === "supervisor" && m.kind === "event" && m.from.role === "core" && /D001/.test(m.body)));

  const dup: any = await s.call("implementor", "request_decision", { question: "  which PORT? ", context: "again" });
  assert.deepEqual([dup.ok, dup.requestId, dup.duplicateOf], [true, "D001", "D001"]);
  assert.equal(s.state.run.decisions!.length, 1);
  const other: any = await s.call("implementor", "request_decision", { question: "Which db?", context: "c" });
  assert.equal(other.requestId, "D002");
});

test("unplanned files: handoff lists them, package_status returns them, approve must address each", async () => {
  const s = await setupRun();
  s.state.run.tasks[0].text = "Edit `a.txt`";
  s.commit({ "a.txt": "a2\n", "notes/scratch.txt": "x\n", "extra.md": "y\n" });
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  const msg = s.host.threads.get(s.idOf("reviewer"))!.messages[0];
  assert.match(msg, /notes\/scratch\.txt.*unplanned/);
  assert.doesNotMatch(msg, /a\.txt.*unplanned/);
  const st: any = await s.call("reviewer", "package_status");
  assert.deepEqual(st.changedFiles, [{ path: "a.txt", planned: true }, { path: "extra.md", planned: false }, { path: "notes/scratch.txt", planned: false }]);
  const no: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok" });
  assert.match(no.error, /extra\.md/);
  assert.match(no.error, /notes\/scratch\.txt/);
  assert.ok(no.allowedNext.includes("review_verdict"));
  const blank: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok", unplannedFiles: [{ path: "extra.md", justification: " " }, { path: "notes/scratch.txt", justification: "needed" }] });
  assert.match(blank.error, /extra\.md/);
  assert.doesNotMatch(blank.error, /scratch/);
  // naming the file in a finding also addresses it; a finding turns the verdict into 'changes', which is never gated
  const ch: any = await s.call("reviewer", "review_verdict", { verdict: "changes", summary: "no", findings: [{ severity: "minor", text: "remove it" }] });
  assert.equal(ch.ok, true);
});

test("unplanned files: justified files let an approval through", async () => {
  const s = await setupRun();
  s.state.run.tasks[0].text = "Edit `a.txt`";
  s.commit({ "notes/scratch.txt": "x\n" });
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  const r: any = await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok", unplannedFiles: [{ path: "notes/scratch.txt", justification: "fixture for the test" }] });
  assert.equal(r.ok, true, JSON.stringify(r));
});
