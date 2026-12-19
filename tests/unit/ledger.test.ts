import { test } from "node:test";
import assert from "node:assert/strict";
import { requirementStatus, validateReport } from "../../src/core/ledger.ts";
import type { LedgerEntry, Run, WorkPackage } from "../../src/core/types.ts";

const req = (id: string) => ({ id, kind: "functional" as const, text: `text ${id}` });
const wp = (id: string, requirementIds: string[], merged = true): WorkPackage =>
  ({ id, requirementIds, state: merged ? "merged" : "in_progress", attempts: [{ n: 1, outcome: merged ? "merged" : "active" }] }) as unknown as WorkPackage;
const mkRun = (extra: Partial<Run> = {}): Run =>
  ({ requirements: ["FR-001", "FR-002", "FR-003"].map(req), outOfScope: [], decisions: [], packages: [wp("WP01", ["FR-001", "FR-002"], false)], ...extra }) as unknown as Run;
const met = (id: string) => ({ id, status: "met", evidence: "ran the command, saw output" });
const problems = (run: Run, entries: unknown) => {
  const r = validateReport(run, run.packages[0], entries);
  assert.equal(r.ok, false);
  return r.ok ? "" : r.problems.join("; ");
};

test("validateReport names every problem", () => {
  const run = mkRun();
  assert.match(problems(run, [met("FR-001")]), /missing.*FR-002/);
  assert.match(problems(run, undefined), /missing.*FR-001.*FR-002/);
  assert.match(problems(run, [met("FR-001"), met("FR-002"), met("FR-003")]), /FR-003.*not assigned/);
  assert.match(problems(run, [met("FR-001"), { id: "FR-002", status: "met", evidence: "short  " }]), /FR-002.*evidence/);
  assert.match(problems(run, [met("FR-001"), { id: "FR-002", status: "not_met" }]), /FR-002.*reason/);
  assert.match(problems(run, [met("FR-001"), { id: "FR-002", status: "not_verifiable", reason: " " }]), /FR-002.*reason/);
  assert.match(problems(run, [met("FR-001"), met("FR-001"), met("FR-002")]), /FR-001.*twice/);
  assert.match(problems(run, [met("FR-001"), { id: "FR-002", status: "bogus" }]), /FR-002.*status/);
});

test("validateReport accepts a full report, normalised; waived ids are not required", () => {
  const run = mkRun();
  const r = validateReport(run, run.packages[0], [met("FR-001"), { id: "FR-002", status: "not_verifiable", reason: " no browser " }]);
  assert.deepEqual(r, { ok: true, entries: [met("FR-001"), { id: "FR-002", status: "not_verifiable", reason: "no browser" }] });
  const waived = mkRun({ decisions: [{ id: "D001", state: "decided", waiveRequirements: ["FR-002"] }] as any });
  assert.equal(validateReport(waived, waived.packages[0], [met("FR-001")]).ok, true);
  assert.equal(validateReport(waived, waived.packages[0], [met("FR-001"), met("FR-002")]).ok, true); // allowed
  const open = mkRun({ decisions: [{ id: "D001", state: "open", waiveRequirements: ["FR-002"] }] as any });
  assert.equal(validateReport(open, open.packages[0], [met("FR-001")]).ok, false); // only decided waivers count
});

test("a run without requirements needs no report", () => {
  const run = { packages: [{ id: "WP01", attempts: [] }] } as unknown as Run;
  assert.deepEqual(validateReport(run, run.packages[0], undefined), { ok: true, entries: [] });
});

const entry = (requirementId: string, packageId: string, status: LedgerEntry["status"], role: LedgerEntry["role"] = "acceptor", attempt = 1): LedgerEntry =>
  ({ at: "t", requirementId, packageId, attempt, role, status });

test("requirementStatus follows the derivation table", () => {
  const run = mkRun({
    requirements: ["FR-001", "FR-002", "FR-003", "FR-004", "FR-005", "FR-006"].map(req),
    outOfScope: [{ id: "FR-005", reason: "later" }],
    decisions: [{ id: "D001", state: "decided", waiveRequirements: ["FR-006"] }] as any,
    packages: [wp("WP01", ["FR-001", "FR-002", "FR-003", "FR-006"]), wp("WP02", ["FR-001", "FR-002"]), wp("WP03", ["FR-004"], false)],
  });
  const ledger = [
    entry("FR-001", "WP01", "met"), entry("FR-001", "WP02", "met"),
    entry("FR-002", "WP01", "met"), entry("FR-002", "WP02", "not_verifiable"),
    entry("FR-003", "WP01", "not_verifiable", "acceptor", 0), entry("FR-003", "WP01", "met", "reviewer"), // reviewer entries and old attempts do not count
    entry("FR-006", "WP01", "met"),
  ];
  const s = requirementStatus(run, ledger);
  assert.deepEqual(Object.fromEntries(s), {
    "FR-001": "met", "FR-002": "not_verifiable", "FR-003": "pending", "FR-004": "pending", "FR-005": "out_of_scope", "FR-006": "waived",
  });
  // the latest acceptor entry of the merged attempt wins
  assert.equal(requirementStatus(run, [...ledger, entry("FR-003", "WP01", "not_verifiable")]).get("FR-003"), "not_verifiable");
});
