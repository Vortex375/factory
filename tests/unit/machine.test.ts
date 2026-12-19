import { test } from "node:test";
import assert from "node:assert/strict";
import type { Agent, Attempt, Finding, Run, WorkPackage } from "../../src/core/types.ts";
import * as m from "../../src/core/machine.ts";

const NOW = "2026-01-01T00:00:00Z";
const config = {
  defaultModel: "x", maxParallelPackages: 2, supervisorIntervalMinutes: 5, stuckThresholdMinutes: 10,
  maxReviewCycles: 2, maxAcceptanceRejections: 2, maxAttempts: 2, maxFeatureReviewRounds: 2, dashboardPort: 1,
  t3: { providerInstance: "p", endpoint: "e", tokenFile: "t" },
};
const att = (o: Partial<Attempt> = {}): Attempt => ({
  n: 1, mode: "fresh", worktreePath: "/w1", branch: "b1", baseShaAtStart: "s0", phase: "implementing",
  reviewCycles: 0, acceptanceRejections: 0, openFindings: [], outcome: "active", agents: {}, ...o,
});
const wp = (id: string, o: Partial<WorkPackage> = {}): WorkPackage => ({
  id, title: id, brief: "", amendments: [], taskIds: [], dependsOn: [], groupingReason: "", state: "planned", attempts: [], ...o,
});
const run = (packages: WorkPackage[]): Run => ({
  id: "r", featureDir: "f", repoRoot: "/r", baseBranch: "main", baseShaAtStart: "s0", status: "running", config,
  startedAt: NOW, t3: { projectId: "", groupId: "", providerInstance: "" }, tasks: [], packages, pendingDeliveries: [], agents: [],
});
const active = (phase: Attempt["phase"], o: Partial<Attempt> = {}) =>
  run([wp("WP01", { state: "in_progress", attempts: [att({ phase, ...o })] })]);
const info = { worktreePath: "/w2", branch: "b2", baseSha: "s1" };
const ok = (r: m.Result) => { assert.ok(r.ok, r.ok ? "" : r.error); return r; };
const rej = (r: m.Result | m.AgentResult) => { assert.ok(!r.ok); return r as m.Err; };
const A = (o: Partial<Agent>): Agent => ({
  id: "a1", role: "implementor", packageId: "WP01", attempt: 1, title: "", model: "", link: "", state: "working",
  lastActivityAt: NOW, lastMessageAt: NOW, startedAt: NOW, ...o,
});
const a1 = (r: Run) => r.packages[0].attempts[0];
const maj: Finding = { severity: "major", text: "bad" };
const min: Finding = { severity: "minor", text: "nit" };
const routes = (r: m.Ok) => r.effects.filter((e) => e.type === "route");

test("helpers: phaseHolderRole, isReady, activePackageCount, currentAttempt", () => {
  assert.equal(m.phaseHolderRole("implementing"), "implementor");
  assert.equal(m.phaseHolderRole("reviewing"), "reviewer");
  assert.equal(m.phaseHolderRole("accepting"), "acceptor");
  assert.equal(m.phaseHolderRole("done"), undefined);
  const r = run([wp("WP01", { state: "merged" }), wp("WP02", { dependsOn: ["WP01"] }), wp("WP03", { dependsOn: ["WP02"] }), wp("WP04", { state: "failed" })]);
  assert.ok(m.isReady(r, "WP02"));
  assert.ok(!m.isReady(r, "WP03"));
  assert.ok(m.isReady(r, "WP04"));
  assert.ok(!m.isReady(r, "WP01"));
  assert.equal(m.activePackageCount(active("reviewing")), 1);
  assert.equal(m.currentAttempt(wp("W")), undefined);
});

test("startAttempt: planned -> in_progress, input not mutated", () => {
  const r = run([wp("WP01")]);
  const before = structuredClone(r);
  const out = ok(m.startAttempt(r, "WP01", "fresh", { ...info, guidance: "g" }, NOW));
  assert.deepEqual(r, before);
  assert.equal(out.run.packages[0].state, "in_progress");
  assert.equal(a1(out.run).phase, "implementing");
  assert.equal(out.run.packages[0].startedAt, NOW);
});

test("startAttempt rejects: unready, capacity, attempts exhausted, continue without previous, unknown", () => {
  const e1 = rej(m.startAttempt(run([wp("WP01", { dependsOn: ["WP02"] }), wp("WP02")]), "WP01", "fresh", info, NOW));
  assert.match(e1.error, /not ready/);
  assert.ok(e1.allowedNext.includes("start_attempt"));
  const full = run([wp("A", { state: "in_progress", attempts: [att()] }), wp("B", { state: "in_progress", attempts: [att()] }), wp("WP01")]);
  assert.match(rej(m.startAttempt(full, "WP01", "fresh", info, NOW)).error, /capacity/);
  const used = run([wp("WP01", { state: "failed", attempts: [att({ outcome: "failed" }), att({ n: 2, outcome: "failed" })] })]);
  assert.match(rej(m.startAttempt(used, "WP01", "fresh", info, NOW)).error, /attempts/);
  assert.match(rej(m.startAttempt(run([wp("WP01")]), "WP01", "continue", info, NOW)).error, /no previous attempt/);
  assert.match(rej(m.startAttempt(run([wp("WP01", { state: "in_progress", attempts: [att()] })]), "WP01", "fresh", info, NOW)).error, /not ready/);
  assert.match(rej(m.startAttempt(run([]), "X", "fresh", info, NOW)).error, /unknown/);
});

test("startAttempt: fresh uses new worktree, continue reuses previous worktree and branch", () => {
  const failed = run([wp("WP01", { state: "failed", attempts: [att({ outcome: "failed" })] })]);
  const f = ok(m.startAttempt(failed, "WP01", "fresh", info, NOW));
  assert.equal(f.run.packages[0].attempts[1].worktreePath, "/w2");
  assert.equal(f.run.packages[0].attempts[1].n, 2);
  const c = ok(m.startAttempt(failed, "WP01", "continue", info, NOW));
  const n = c.run.packages[0].attempts[1];
  assert.equal(n.worktreePath, "/w1");
  assert.equal(n.branch, "b1");
  assert.equal(n.baseShaAtStart, "s1");
  assert.equal(n.mode, "continue");
});

test("handoff: implementing -> reviewing, routes to reviewer", () => {
  const out = ok(m.handoff(active("implementing"), "WP01", "implementor", "done", NOW));
  assert.equal(a1(out.run).phase, "reviewing");
  assert.deepEqual(routes(out).map((e) => e.type === "route" && e.toRole), ["reviewer"]);
  assert.ok(out.effects.some((e) => e.type === "board"));
});

test("handoff rejected: wrong role, wrong phase (allowedNext)", () => {
  const e1 = rej(m.handoff(active("implementing"), "WP01", "reviewer", "x", NOW));
  assert.ok(!e1.allowedNext.includes("handoff_to_review"));
  assert.ok(e1.allowedNext.includes("board_read"));
  const e2 = rej(m.handoff(active("reviewing"), "WP01", "implementor", "x", NOW));
  assert.ok(e2.allowedNext.includes("board_post"));
  assert.ok(!e2.allowedNext.includes("handoff_to_review"));
  assert.match(rej(m.handoff(run([wp("WP01")]), "WP01", "implementor", "x", NOW)).error, /no active attempt/);
});

test("reviewVerdict approve: -> accepting, reviewedSha, routes to acceptor", () => {
  const out = ok(m.reviewVerdict(active("reviewing"), "WP01", "reviewer", { verdict: "approve", summary: "ok", head: "h1" }, NOW));
  assert.equal(a1(out.run).phase, "accepting");
  assert.equal(a1(out.run).reviewedSha, "h1");
  assert.equal(a1(out.run).reviewCycles, 1);
  assert.deepEqual(routes(out).map((e) => e.type === "route" && e.toRole), ["acceptor"]);
});

test("reviewVerdict changes below limit: -> implementing, findings to implementor", () => {
  const out = ok(m.reviewVerdict(active("reviewing"), "WP01", "reviewer", { verdict: "changes", summary: "s", findings: [maj], head: "h" }, NOW));
  assert.equal(a1(out.run).phase, "implementing");
  assert.deepEqual(a1(out.run).openFindings, [maj]);
  assert.deepEqual(routes(out).map((e) => e.type === "route" && e.toRole), ["implementor"]);
});

test("reviewVerdict approve with minor findings below limit: findings still go back to the implementor", () => {
  const out = ok(m.reviewVerdict(active("reviewing"), "WP01", "reviewer", { verdict: "approve", summary: "s", findings: [min], head: "h" }, NOW));
  assert.equal(a1(out.run).phase, "implementing");
  assert.equal(a1(out.run).reviewedSha, undefined);
  assert.deepEqual(a1(out.run).openFindings, [min]);
  assert.deepEqual(routes(out).map((e) => e.type === "route" && e.toRole), ["implementor"]);
  assert.ok(out.effects.some((e) => e.type === "board" && /treated as changes/.test(e.entry.body)));
});

test("reviewVerdict approve with findings at cycle limit: minors become residual, a major fails the attempt", () => {
  const minors = ok(m.reviewVerdict(active("reviewing", { reviewCycles: 1 }), "WP01", "reviewer", { verdict: "approve", summary: "s", findings: [min], head: "h2" }, NOW));
  assert.equal(a1(minors.run).phase, "accepting");
  assert.ok(minors.effects.some((e) => e.type === "board" && e.entry.kind === "residual"));
  const major = ok(m.reviewVerdict(active("reviewing", { reviewCycles: 1 }), "WP01", "reviewer", { verdict: "approve", summary: "s", findings: [maj], head: "h2" }, NOW));
  assert.equal(a1(major.run).outcome, "failed");
});

test("reviewVerdict at cycle limit: only minors => converted to approval with residual", () => {
  const out = ok(m.reviewVerdict(active("reviewing", { reviewCycles: 1 }), "WP01", "reviewer", { verdict: "changes", summary: "s", findings: [min], head: "h2" }, NOW));
  assert.equal(a1(out.run).phase, "accepting");
  assert.equal(a1(out.run).reviewedSha, "h2");
  assert.ok(out.effects.some((e) => e.type === "board" && e.entry.kind === "residual"));
  assert.deepEqual(routes(out).map((e) => e.type === "route" && e.toRole), ["acceptor"]);
});

test("reviewVerdict at cycle limit: a major => attempt failed, supervisor woken, auto-park on last attempt", () => {
  const r = active("reviewing", { reviewCycles: 1, agents: { implementor: "i1", reviewer: "r1" } });
  const out = ok(m.reviewVerdict(r, "WP01", "reviewer", { verdict: "changes", summary: "s", findings: [min, maj], head: "h" }, NOW));
  assert.equal(a1(out.run).outcome, "failed");
  assert.equal(out.run.packages[0].state, "failed");
  assert.ok(out.effects.some((e) => e.type === "wakeSupervisor"));
  assert.ok(out.effects.some((e) => e.type === "terminateAgents" && e.agentIds.join() === "i1,r1"));
});

test("reviewVerdict rejected: changes without findings, wrong role, wrong phase", () => {
  assert.match(rej(m.reviewVerdict(active("reviewing"), "WP01", "reviewer", { verdict: "changes", summary: "s", head: "h" }, NOW)).error, /findings/);
  const e = rej(m.reviewVerdict(active("reviewing"), "WP01", "acceptor", { verdict: "approve", summary: "s", head: "h" }, NOW));
  assert.ok(!e.allowedNext.includes("review_verdict"));
  const e2 = rej(m.reviewVerdict(active("implementing"), "WP01", "reviewer", { verdict: "approve", summary: "s", head: "h" }, NOW));
  assert.ok(!e2.allowedNext.includes("review_verdict"));
});

test("acceptanceReject below limit: -> implementing, findings forced major", () => {
  const out = ok(m.acceptanceReject(active("accepting"), "WP01", "acceptor", "no", [min], NOW));
  assert.equal(a1(out.run).phase, "implementing");
  assert.equal(a1(out.run).acceptanceRejections, 1);
  assert.equal(a1(out.run).openFindings[0].severity, "major");
});

test("acceptanceReject at limit: attempt failed", () => {
  const out = ok(m.acceptanceReject(active("accepting", { acceptanceRejections: 1 }), "WP01", "acceptor", "no", [maj], NOW));
  assert.equal(a1(out.run).outcome, "failed");
  assert.equal(out.run.packages[0].state, "failed");
});

test("acceptanceReject rejected: wrong role / phase / no findings (allowedNext for acceptor)", () => {
  const e = rej(m.acceptanceReject(active("reviewing"), "WP01", "acceptor", "no", [maj], NOW));
  assert.ok(!e.allowedNext.includes("acceptance_verdict"));
  const ok1 = active("accepting");
  assert.deepEqual(m.allowedNext(ok1, "WP01", "acceptor").slice(0, 3), ["acceptance_verdict", "sync_with_base", "complete_package"]);
  assert.match(rej(m.acceptanceReject(ok1, "WP01", "acceptor", "no", [], NOW)).error, /findings/);
  assert.ok(!rej(m.acceptanceReject(ok1, "WP01", "implementor", "no", [maj], NOW)).allowedNext.includes("acceptance_verdict"));
});

test("syncConflict: accepting -> implementing, clears shas, routes conflict", () => {
  const out = ok(m.syncConflict(active("accepting", { reviewedSha: "a", acceptedSha: "b" }), "WP01", "acceptor", ["x.ts"], NOW));
  assert.equal(a1(out.run).phase, "implementing");
  assert.equal(a1(out.run).reviewedSha, undefined);
  assert.equal(a1(out.run).acceptedSha, undefined);
  assert.equal(a1(out.run).acceptanceRejections, 0);
  assert.ok(routes(out).some((e) => e.type === "route" && e.kind === "conflict" && e.toRole === "implementor"));
  rej(m.syncConflict(active("reviewing"), "WP01", "acceptor", ["x"], NOW));
});

test("complete: accepting -> done, package merged, supervisor woken", () => {
  const out = ok(m.complete(active("accepting"), "WP01", "acceptor", "evidence", "h", NOW));
  assert.equal(a1(out.run).phase, "done");
  assert.equal(a1(out.run).outcome, "merged");
  assert.equal(a1(out.run).acceptedSha, "h");
  assert.equal(out.run.packages[0].state, "merged");
  assert.ok(out.effects.some((e) => e.type === "wakeSupervisor"));
  rej(m.complete(active("implementing"), "WP01", "acceptor", "e", "h", NOW));
  rej(m.complete(active("accepting"), "WP01", "reviewer", "e", "h", NOW));
});

test("failAttempt: supervisor fails any active phase", () => {
  for (const p of ["implementing", "reviewing", "accepting"] as const) {
    const out = ok(m.failAttempt(active(p), "WP01", "stuck", NOW));
    assert.equal(a1(out.run).outcome, "failed");
    assert.equal(a1(out.run).failureReason, "stuck");
    assert.equal(out.run.packages[0].state, "failed");
  }
  const e = rej(m.failAttempt(run([wp("WP01")]), "WP01", "x", NOW));
  assert.ok(e.allowedNext.includes("start_attempt"));
});

test("auto-park when attempts == maxAttempts", () => {
  const r = run([wp("WP01", { state: "in_progress", attempts: [att({ outcome: "failed" }), att({ n: 2 })] })]);
  const out = ok(m.failAttempt(r, "WP01", "again", NOW));
  assert.equal(out.run.packages[0].state, "parked");
  assert.equal(out.run.packages[0].finishedAt, NOW);
});

test("park: failed -> parked with writeup; other states rejected; parked cannot restart", () => {
  const r = run([wp("WP01", { state: "failed", attempts: [att({ outcome: "failed" })] })]);
  const out = ok(m.park(r, "WP01", "why", NOW));
  assert.equal(out.run.packages[0].state, "parked");
  assert.equal(out.run.packages[0].parkedWriteup, "why");
  assert.match(rej(m.park(active("implementing"), "WP01", "w", NOW)).error, /only failed/);
  rej(m.startAttempt(out.run, "WP01", "fresh", info, NOW));
});

test("registerAgent: sets attempt slot; rejects second live agent per (package, attempt, role)", () => {
  const r = active("implementing");
  const one = m.registerAgent(r, [], A({}));
  assert.ok(one.ok);
  if (!one.ok) return;
  assert.equal(a1(one.run).agents.implementor, "a1");
  const e = rej(m.registerAgent(one.run, one.agents, A({ id: "a2" })));
  assert.match(e.error, /already running/);
  assert.ok(m.registerAgent(one.run, one.agents, A({ id: "a3", role: "reviewer" })).ok);
  assert.ok(!m.registerAgent(one.run, one.agents, A({ id: "a4", attempt: 9 })).ok);
});

test("registerAgent: at most one live supervisor", () => {
  const r = run([]);
  const s = m.registerAgent(r, [], A({ id: "s1", role: "supervisor", packageId: undefined, attempt: undefined }));
  assert.ok(s.ok);
  if (!s.ok) return;
  assert.equal(s.run.supervisorAgentId, "s1");
  const e = rej(m.registerAgent(s.run, s.agents, A({ id: "s2", role: "supervisor", packageId: undefined, attempt: undefined })));
  assert.match(e.error, /supervisor/);
});

test("terminateAgent: marks terminated with replacedBy, frees slot so a replacement can register", () => {
  const r = active("implementing");
  const one = m.registerAgent(r, [], A({}));
  assert.ok(one.ok);
  if (!one.ok) return;
  const t = m.terminateAgent(one.run, one.agents, "a1", "stuck", NOW, "a2");
  assert.ok(t.ok);
  if (!t.ok) return;
  assert.equal(t.agents[0].state, "terminated");
  assert.equal(t.agents[0].replacedBy, "a2");
  assert.equal(t.agents[0].endReason, "stuck");
  assert.equal(a1(t.run).agents.implementor, undefined);
  assert.ok(m.registerAgent(t.run, t.agents, A({ id: "a2" })).ok);
  assert.ok(!m.terminateAgent(r, [], "nope", "x", NOW).ok);
});

test("setAgentState updates state; unknown agent rejected", () => {
  const out = m.setAgentState([A({})], "a1", "stuck", NOW);
  assert.ok(Array.isArray(out) && out[0].state === "stuck");
  assert.ok(!Array.isArray(m.setAgentState([], "a1", "stuck", NOW)));
});

test("reviewVerdict: a not_met requirement becomes a major finding first, even on approve", () => {
  const r = m.reviewVerdict(active("reviewing"), "WP01", "reviewer", {
    verdict: "approve", summary: "ok", head: "h1", findings: [{ severity: "minor", text: "nit" }],
    requirements: [{ id: "FR-001", status: "met", evidence: "ran it, fine" }, { id: "FR-002", status: "not_met", reason: "no goodbye" }],
  }, NOW);
  assert.ok(r.ok);
  const a = r.run.packages[0].attempts[0];
  assert.equal(a.phase, "implementing");
  assert.deepEqual(a.openFindings, [{ severity: "major", text: "[REQ FR-002] no goodbye" }, { severity: "minor", text: "nit" }]);
  assert.ok(r.effects.some((e) => e.type === "route" && e.toRole === "implementor" && e.body.includes("[major] [REQ FR-002] no goodbye")));
});
