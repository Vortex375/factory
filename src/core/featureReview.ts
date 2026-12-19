// Feature-level review (specs/003-thorough-verification, research R1-R3): when a round is due, its brief, and the findings left open.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { envSections } from "./config.ts";
import { addDetachedWorktree, mergeCommits, refSha, removeWorktree } from "./git.ts";
import { readLedger, requirementStatus } from "./ledger.ts";
import type { Effect } from "./machine.ts";
import { appendAction, createBoard } from "./store.ts";
import type { RunPaths } from "./store.ts";
import type { FeatureFinding, FeatureReview, Run } from "./types.ts";

export const BOARD = "FEATURE"; // boards/FEATURE.md

export const lastRound = (run: Run): FeatureReview | undefined => run.featureReviews?.at(-1);
export const running = (run: Run): FeatureReview | undefined => run.featureReviews?.find((r) => r.state === "running");

/** Findings of the last round that no fix package or decision resolved. */
export const unresolved = (run: Run): FeatureFinding[] => {
  const last = lastRound(run);
  return last?.state === "done" ? last.findings.filter((f) => !f.resolvedBy) : [];
};

/** How a finding was resolved, for boards and the report. */
export const resolution = (f: FeatureFinding): string =>
  !f.resolvedBy ? "unresolved" : "packageId" in f.resolvedBy ? `fixed by ${f.resolvedBy.packageId}` : `decided in ${f.resolvedBy.decisionId}`;

/**
 * The trigger (research R2): every package merged or parked and one merged, no round running, below the limit, and
 * either no round yet or the last round's findings all resolved with at least one fixed by a (now finished) fix package.
 * A round that found nothing, or whose findings were only decided, changed no code: no new round.
 */
export function due(run: Run): boolean {
  if (run.status !== "running" && run.status !== "paused_host") return false;
  const pkgs = run.packages;
  if (!pkgs.some((p) => p.state === "merged") || !pkgs.every((p) => p.state === "merged" || p.state === "parked")) return false;
  const rounds = run.featureReviews ?? [];
  if (running(run) || rounds.length >= run.config.maxFeatureReviewRounds) return false;
  const last = rounds.at(-1);
  return !last || (!unresolved(run).length && last.findings.some((f) => f.resolvedBy && "packageId" in f.resolvedBy));
}

/** Why `finish_run` must wait for the feature review, with the tools that move it on; undefined when it may proceed. */
export function finishBlock(run: Run): { error: string; allowedNext: string[] } | undefined {
  const last = lastRound(run);
  if (running(run)) return { error: `feature review round ${last!.round} is running; finish_run after its verdict`, allowedNext: ["status_report", "nudge_agent", "replace_agent"] };
  if (due(run)) return { error: "a feature review round is due and starts automatically; finish_run after its verdict", allowedNext: ["status_report"] };
  const open = unresolved(run);
  if (open.length && last!.round < run.config.maxFeatureReviewRounds) {
    return { error: `unresolved feature review findings: ${open.map((f) => f.id).join(", ")}; resolve each with a fix package (plan_packages with fixes) or decide (findingIds)`, allowedNext: ["plan_packages", "decide"] };
  }
}

/** The brief of a round, also returned by `feature_review_read`. */
export function roundBrief(run: Run, repoRoot: string, paths: RunPaths, fr: FeatureReview): string {
  const status = requirementStatus(run, readLedger(paths));
  const reqs = (run.requirements ?? []).map((r) => `- ${r.id} [${status.get(r.id)}]: ${r.text}`).join("\n");
  let merges: string[] = [];
  try { merges = mergeCommits(repoRoot, fr.baseRange); } catch { /* the range is informational */ }
  const earlier = (run.featureReviews ?? []).filter((r) => r.round < fr.round && r.state === "done")
    .map((r) => `### Round ${r.round}\n${r.findings.map((f) => `- ${f.id} [${f.severity}] ${f.text} (${f.locations.join(", ") || "no location"}): ${resolution(f)}`).join("\n") || "no findings"}`).join("\n");
  return [
    `Feature review, round ${fr.round} of ${run.config.maxFeatureReviewRounds}.`,
    `Feature directory: ${run.featureDir} (spec: ${run.featureDir}/spec.md${existsSync(join(repoRoot, run.featureDir, "contracts")) ? `; contracts: ${run.featureDir}/contracts/` : "; no contracts"})`,
    `Base branch: ${run.baseBranch}. Range: ${fr.baseRange}.`,
    `Worktree: ${fr.worktreePath} (detached at the base branch head; read-only, do not modify files).`,
    ...(reqs ? [`## Requirements\n${reqs}`] : []),
    `## Packages\n${run.packages.map((p) => `- ${p.id} ${p.state}: ${p.title}${p.fixes?.length ? ` (fixes ${p.fixes.join(", ")})` : ""}`).join("\n")}`,
    `## Merge commits\n${merges.join("\n") || "none found"}`,
    ...(earlier ? [`## Earlier rounds\n${earlier}`] : []),
    ...envSections(repoRoot, run.config),
    "Review the whole feature as one change. Call feature_review_verdict once when done.",
  ].join("\n\n");
}

/**
 * If a round is due: record it, create its worktree, and return the run with the brief to route to the feature reviewer.
 * Synchronous, so callers holding the tool lock never start a round twice.
 */
export function startIfDue(run: Run, repoRoot: string, paths: RunPaths, now: string): { run: Run; effects: Effect[] } | undefined {
  if (!due(run)) return;
  const round = (run.featureReviews?.length ?? 0) + 1;
  const worktreePath = join(".factory", run.id, "worktrees", `feature-r${round}`);
  const head = refSha(repoRoot, run.baseBranch);
  const abs = resolve(repoRoot, worktreePath);
  if (existsSync(abs)) removeWorktree(repoRoot, abs); // left by a crash between creating it and saving
  addDetachedWorktree(repoRoot, abs, head);
  const fr: FeatureReview = { round, state: "running", worktreePath, baseRange: `${run.baseShaAtStart}..${head}`, startedAt: now, findings: [], releaseNotes: [] };
  const next = { ...run, featureReviews: [...(run.featureReviews ?? []), fr] };
  if (!existsSync(paths.board(BOARD))) createBoard(paths, BOARD, "Feature review", "Rounds of whole-feature review: verdicts, findings and how each was resolved.");
  appendAction(paths, { at: now, action: "core.feature_review_started", reason: `every package is merged or parked: feature review round ${round}`, details: { round, baseRange: fr.baseRange } });
  return { run: next, effects: [{ type: "route", toRole: "featureReviewer", kind: "brief", body: roundBrief(next, repoRoot, paths, fr) }] };
}

/** After a restart: the running round has no live reviewer, so send its brief again (the router launches a new one). */
export function relaunch(run: Run, repoRoot: string, paths: RunPaths): Effect[] {
  const fr = running(run);
  const alive = fr?.agentId && run.agents.some((a) => a.id === fr.agentId && a.state !== "terminated");
  return fr && !alive ? [{ type: "route", toRole: "featureReviewer", kind: "brief", body: roundBrief(run, repoRoot, paths, fr) }] : [];
}
