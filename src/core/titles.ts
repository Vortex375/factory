import type { Role } from "./types.ts";

/** T3 thread title convention (data-model.md Agent.title, FR-071). */
export function titleFor(role: Role, packageId?: string, attempt = 1): string {
  if (role === "featureReviewer") return attempt > 1 ? `Feature - Reviewer (round ${attempt})` : "Feature - Reviewer";
  if (role === "supervisor" || !packageId) return "Supervisor";
  return `${packageId} - ${role[0].toUpperCase()}${role.slice(1)}${attempt > 1 ? ` (attempt ${attempt})` : ""}`;
}
