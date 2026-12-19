import { test } from "node:test";
import assert from "node:assert/strict";
import { due, unresolved } from "../../src/core/featureReview.ts";
import type { FeatureFinding, FeatureReview, PackageState, Run } from "../../src/core/types.ts";

const fin = (id: string, o: Partial<FeatureFinding> = {}): FeatureFinding => ({ id, severity: "major", text: "t", locations: [], ...o });
const round = (n: number, state: FeatureReview["state"], findings: FeatureFinding[] = []): FeatureReview =>
  ({ round: n, state, worktreePath: "w", baseRange: "a..b", startedAt: "t", findings, releaseNotes: [] });
const mk = (states: PackageState[], featureReviews: FeatureReview[] = [], max = 2, status = "running"): Run =>
  ({ status, config: { maxFeatureReviewRounds: max }, featureReviews, packages: states.map((state, i) => ({ id: `WP0${i + 1}`, state })) }) as unknown as Run;

test("due: all packages merged or parked, at least one merged, no round yet", () => {
  assert.equal(due(mk(["merged", "merged"])), true);
  assert.equal(due(mk(["merged", "parked"])), true);
  assert.equal(due(mk([])), false);
  assert.equal(due(mk(["merged", "in_progress"])), false);
  assert.equal(due(mk(["merged", "planned"])), false);
  assert.equal(due(mk(["merged", "failed"])), false);
});

test("due: all parked is never due; an ended run is not due", () => {
  assert.equal(due(mk(["parked", "parked"])), false);
  assert.equal(due(mk(["merged"], [], 2, "finished")), false);
});

test("due: not while a round is running", () => {
  assert.equal(due(mk(["merged"], [round(1, "running")])), false);
});

test("due: next round needs every finding of the last round resolved, one of them by a fix package", () => {
  const byPkg = fin("R1-F1", { resolvedBy: { packageId: "WP02" } });
  assert.equal(due(mk(["merged", "merged"], [round(1, "done", [byPkg])])), true);
  assert.equal(due(mk(["merged", "merged"], [round(1, "done", [byPkg, fin("R1-F2")])])), false); // one unresolved
  assert.equal(due(mk(["merged", "planned"], [round(1, "done", [byPkg])])), false); // fix package not merged
  assert.equal(due(mk(["merged", "merged"], [round(1, "done", [])])), false); // clean round: done
  assert.equal(due(mk(["merged"], [round(1, "done", [fin("R1-F1", { resolvedBy: { decisionId: "D001" } })])])), false); // decided only: no code changed
});

test("due: not at the round limit", () => {
  const byPkg = fin("R1-F1", { resolvedBy: { packageId: "WP02" } });
  assert.equal(due(mk(["merged", "merged"], [round(1, "done", [byPkg])], 1)), false);
  assert.equal(due(mk(["merged", "merged"], [round(1, "done", [byPkg])], 2)), true);
});

test("unresolved lists the last round's findings without resolvedBy", () => {
  const r1 = round(1, "done", [fin("R1-F1")]);
  const r2 = round(2, "done", [fin("R2-F1"), fin("R2-F2", { resolvedBy: { decisionId: "D001" } }), fin("R2-F3", { severity: "minor" })]);
  assert.deepEqual(unresolved(mk(["merged"], [r1, r2])).map((f) => f.id), ["R2-F1", "R2-F3"]);
  assert.deepEqual(unresolved(mk(["merged"])), []);
  assert.deepEqual(unresolved(mk(["merged"], [round(1, "running")])), []);
});
