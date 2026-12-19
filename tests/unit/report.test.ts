import { test } from "node:test";
import assert from "node:assert/strict";
import { endStatus, generatedSections } from "../../src/core/report.ts";
import type { Decision, LedgerEntry, Run } from "../../src/core/types.ts";

const dec = (o: Partial<Decision>): Decision => ({
  id: "D001", question: "q?", context: "", options: ["a", "b"], requirementIds: [], taskIds: [], state: "decided", raisedAt: "2026-01-01T00:00:00Z",
  waiveRequirements: [], allowOpenTasks: [], ...o,
});
const entry = (requirementId: string, status: LedgerEntry["status"], o: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ at: "t", requirementId, packageId: "WP01", attempt: 1, role: "acceptor", status, evidence: status === "met" ? "ran the thing, ok" : undefined, reason: status === "met" ? undefined : "no browser", ...o });
const mk = (o: Partial<Run> = {}): Run => ({
  id: "r", status: "running", baseBranch: "main", startedAt: "2026-01-01T00:00:00Z",
  tasks: [{ id: "T001", done: true, parallel: false, phase: "p", text: "one", packageId: "WP01" }],
  requirements: [{ id: "FR-001", kind: "functional", text: "a" }, { id: "FR-002", kind: "functional", text: "b" }],
  packages: [{ id: "WP01", title: "T", brief: "", amendments: [], taskIds: ["T001"], dependsOn: [], groupingReason: "", state: "merged",
    requirementIds: ["FR-001", "FR-002"], attempts: [{ n: 1, outcome: "merged" } as any] }],
  outOfScope: [], decisions: [], specHash: "h1", ...o,
} as unknown as Run);
const allMet = [entry("FR-001", "met"), entry("FR-002", "met")];

test("endStatus: finished when all merged, nothing open, every requirement met or out of scope", () => {
  assert.equal(endStatus(mk(), allMet), "finished");
  assert.equal(endStatus(mk({ outOfScope: [{ id: "FR-002", reason: "later" }] }), [entry("FR-001", "met")]), "finished");
});

test("endStatus: ended_parked for a parked package, or when nothing can move and not all are merged", () => {
  const r = mk();
  r.packages[0].state = "parked";
  assert.equal(endStatus(r, allMet), "ended_parked");
  const f = mk();
  f.packages[0].state = "planned";
  f.packages[0].dependsOn = ["WP09"]; // never ready
  assert.equal(endStatus(f, []), "ended_parked");
});

test("endStatus: ended_incomplete for an open task, an open decision, or a requirement that is not met", () => {
  const openTask = mk();
  openTask.tasks[0] = { ...openTask.tasks[0], done: false, openReason: "r", decisionId: "D001" };
  assert.equal(endStatus(openTask, allMet), "ended_incomplete");
  assert.equal(endStatus(mk({ decisions: [dec({ state: "open" })] }), allMet), "ended_incomplete");
  assert.equal(endStatus(mk(), [entry("FR-001", "met"), entry("FR-002", "not_verifiable")]), "ended_incomplete");
  assert.equal(endStatus(mk({ decisions: [dec({ waiveRequirements: ["FR-002"] })] }), [entry("FR-001", "met")]), "ended_incomplete"); // waived
  assert.equal(endStatus(mk(), [entry("FR-001", "met")]), "ended_incomplete"); // pending
});

test("generatedSections: in contract order, empty ones omitted, Spec changed only on a different hash", () => {
  const run = mk({
    decisions: [dec({ id: "D001", choice: "skip", reasoning: "why", packageId: "WP01" }), dec({ id: "D002", state: "open", question: "later?" })],
  });
  run.tasks[0] = { ...run.tasks[0], done: false, openReason: "needs device", decisionId: "D001" };
  const md = generatedSections(run, [entry("FR-001", "met"), entry("FR-002", "not_verifiable")], "h2");
  const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ["Outcome", "Requirements", "Not verified", "Open tasks", "Decisions made by the Supervisor", "Open decision requests", "Spec changed"]);
  assert.match(md, /ended_incomplete/);
  assert.match(md, /FR-001.*met/);
  assert.match(md, /no browser/);
  assert.match(md, /T001.*needs device.*D001/);
  assert.match(md, /D001[^]*skip[^]*why/);
  assert.match(md, /D002/);
});

test("generatedSections: a clean run has only Outcome and Requirements, and no Spec changed note for the same hash", () => {
  const md = generatedSections(mk(), allMet, "h1");
  assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ["Outcome", "Requirements"]);
  const none = generatedSections(mk({ requirements: [] }), [], "h1");
  assert.deepEqual([...none.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ["Outcome"]);
});

// --- feature review (spec 003, US1) ---

const fr = (n: number, findings: any[], o: any = {}) =>
  ({ round: n, state: "done", worktreePath: "w", baseRange: "a..b", startedAt: "t", summary: `round ${n} summary`, findings, releaseNotes: [], ...o });
const f = (id: string, severity: "major" | "minor", o: any = {}) => ({ id, severity, text: `${id} text`, locations: ["a.ts:1"], ...o });

test("endStatus: ended_incomplete when the last round is at the limit with an unresolved major, not for minors", () => {
  const cfg = { maxFeatureReviewRounds: 2 } as any;
  assert.equal(endStatus(mk({ config: cfg, featureReviews: [fr(2, [f("R2-F1", "major")])] }), allMet), "ended_incomplete");
  assert.equal(endStatus(mk({ config: cfg, featureReviews: [fr(2, [f("R2-F1", "minor")])] }), allMet), "finished");
  assert.equal(endStatus(mk({ config: cfg, featureReviews: [fr(2, [f("R2-F1", "major", { resolvedBy: { decisionId: "D001" } })])] }), allMet), "finished");
  assert.equal(endStatus(mk({ config: cfg, featureReviews: [fr(1, [f("R1-F1", "major")])] }), allMet), "finished"); // below the limit finish_run is gated instead
  const r = mk({ config: cfg, featureReviews: [fr(2, [f("R2-F1", "major")])] });
  assert.match(generatedSections(r, allMet, "h1"), /unresolved major finding.*R2-F1/);
});

test("generatedSections: Feature review, Release notes and Standards documents, after the 002 sections", () => {
  const run = mk({
    config: { maxFeatureReviewRounds: 2 } as any,
    featureReviews: [
      fr(1, [f("R1-F1", "major", { resolvedBy: { packageId: "WP02" } }), f("R1-F2", "minor", { resolvedBy: { decisionId: "D001" } })], { releaseNotes: ["migrate the db first"] }),
      fr(2, [f("R2-F1", "minor"), f("R2-F2", "major", { locations: ["b.ts"] })]),
    ],
  });
  (run.packages[0].attempts[0] as any).releaseNotes = "set FLAG=1";
  const md = generatedSections(run, allMet, "h1", ["AGENTS.md", "CONTRIBUTING.md"]);
  const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  assert.deepEqual(heads, ["Outcome", "Requirements", "Feature review", "Release notes", "Standards documents"]);
  assert.match(md, /Round 1[^]*round 1 summary[^]*R1-F1.*major.*R1-F1 text.*a\.ts:1.*WP02/);
  assert.match(md, /R1-F2.*D001/);
  assert.match(md, /Residual[^]*R2-F2[^]*R2-F1/); // majors first
  assert.match(md, /set FLAG=1 \(WP01 attempt 1\)/);
  assert.match(md, /migrate the db first \(feature review round 1\)/);
  assert.match(md, /- AGENTS\.md\n- CONTRIBUTING\.md/);
  assert.deepEqual([...generatedSections(mk(), allMet, "h1").matchAll(/^## (.+)$/gm)].map((m) => m[1]), ["Outcome", "Requirements"]);
});
