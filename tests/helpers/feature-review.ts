// Drives the feature review round that starts once every package is merged: the reviewer finds nothing.
import assert from "node:assert/strict";
import type { Run } from "../../src/core/types.ts";

export async function cleanFeatureReview(run: () => Run, call: (threadId: string, name: string, params?: Record<string, unknown>) => Promise<any>): Promise<void> {
  const rev = run().agents.find((a) => a.role === "featureReviewer" && a.state !== "terminated");
  assert.ok(rev, "a feature review round should be running");
  const r = await call(rev.id, "feature_review_verdict", { summary: "nothing found", findings: [] });
  assert.equal(r.ok, true, JSON.stringify(r));
}
