// Scheduling queries over a run: readiness, active count, free capacity. Rules live in machine.ts; startAttempt enforces them.
import { activePackageCount, isReady } from "./machine.ts";
import type { Run } from "./types.ts";

export { activePackageCount, isReady };
export const readyPackages = (run: Run): string[] => run.packages.filter((p) => isReady(run, p.id)).map((p) => p.id);
export const freeCapacity = (run: Run): number => Math.max(0, run.config.maxParallelPackages - activePackageCount(run));
