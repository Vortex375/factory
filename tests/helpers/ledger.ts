// Helpers for runs started on a spec that has requirements (tests/fixtures/sample-001).
import type { Run } from "../../src/core/types.ts";

/** plan_packages params that assign every requirement of the run to the first package. */
export const planWithAll = (run: Run, packages: Record<string, unknown>[]) => ({
  verification: run.requirements!.filter((r) => r.kind === "success" || r.kind === "scenario")
    .map((r) => ({ requirementId: r.id, method: "test", needs: [], gaps: [] })),
  packages: packages.map((p, i) => ({ ...p, requirementIds: i === 0 ? run.requirements!.map((r) => r.id) : [] })),
});

/** A full requirements report for a package: every assigned requirement `met`, overridden per id. */
export const reportFor = (run: Run, wpId: string, over: Record<string, Record<string, unknown>> = {}) =>
  (run.packages.find((p) => p.id === wpId)!.requirementIds ?? []).map((id) => ({ id, status: "met", evidence: `exercised ${id}, observed ok`, ...over[id] }));

/** A task report for every task of the package, all done; `open` lists ids reported not done (with a reason). */
export const allDone = (run: Run, wpId: string, open: string[] = []) =>
  run.packages.find((p) => p.id === wpId)!.taskIds.map((id) => open.includes(id) ? { id, done: false, reason: "needs a device" } : { id, done: true });
