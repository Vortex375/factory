import { test } from "node:test";
import assert from "node:assert/strict";
import { activePackageCount, freeCapacity, isReady, readyPackages } from "../../src/core/scheduler.ts";
import type { PackageState, Run, WorkPackage } from "../../src/core/types.ts";

const wp = (id: string, state: PackageState, dependsOn: string[] = []): WorkPackage =>
  ({ id, title: id, brief: "", amendments: [], taskIds: [], dependsOn, groupingReason: "", state, attempts: [] });
const run = (packages: WorkPackage[], max = 2) => ({ config: { maxParallelPackages: max }, packages }) as Run;

test("readiness follows dependencies; failed packages are ready for retry; parked ones are not", () => {
  const r = run([wp("A", "merged"), wp("B", "planned", ["A"]), wp("C", "planned", ["B"]), wp("D", "failed"), wp("E", "parked"), wp("F", "in_progress")]);
  assert.deepEqual(readyPackages(r), ["B", "D"]);
  assert.equal(isReady(r, "C"), false);
});

test("capacity: active count and free slots never go below zero", () => {
  const r = run([wp("A", "in_progress"), wp("B", "in_progress"), wp("C", "planned")]);
  assert.equal(activePackageCount(r), 2);
  assert.equal(freeCapacity(r), 0);
  assert.equal(freeCapacity(run([wp("A", "in_progress"), wp("B", "planned")])), 1);
  assert.equal(freeCapacity(run([wp("A", "in_progress"), wp("B", "in_progress"), wp("C", "in_progress")])), 0);
});
