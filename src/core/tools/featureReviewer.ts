// Feature reviewer tools (contracts/factory-tools.md § Feature reviewer). Calls have no package: c.wp / c.att are undefined.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { BOARD, roundBrief, running } from "../featureReview.ts";
import { removeWorktree } from "../git.ts";
import { allowedNext } from "../machine.ts";
import type { Effect } from "../machine.ts";
import { appendAction } from "../store.ts";
import type { FeatureFinding } from "../types.ts";
import type { Call, Handler, Rejection } from "./common.ts";

const rej = (c: Call, error: string): Rejection => ({ ok: false, error, allowedNext: allowedNext(c.run, "", "featureReviewer") });
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim() !== "");
const mine = (c: Call) => running(c.run)?.agentId === c.agent.id ? running(c.run) : undefined;

export const featureReviewer: Record<string, Handler> = {
  feature_review_read(c) {
    const fr = mine(c);
    if (!fr) return rej(c, "your round is not running");
    return { ok: true, result: { round: fr.round, brief: roundBrief(c.run, c.ctx.repoRoot, c.ctx.paths, fr) } };
  },

  feature_review_verdict(c) {
    const fr = mine(c);
    if (!fr) return rej(c, "only the running round's reviewer can give its verdict");
    const fs: any[] = c.params.findings;
    const notes = c.params.releaseNotes ?? [];
    if (!Array.isArray(fs) || fs.some((f) => !f?.text?.trim() || !["major", "minor"].includes(f.severity) || !strs(f.locations))) {
      return rej(c, "each finding needs text, severity major|minor and locations (an array of path or path:line)");
    }
    if (!strs(notes)) return rej(c, "releaseNotes must be an array of non-empty strings");
    const findings: FeatureFinding[] = fs.map((f, i) => ({ id: `R${fr.round}-F${i + 1}`, severity: f.severity, text: f.text, locations: f.locations }));
    const done = { ...fr, state: "done" as const, endedAt: c.now, summary: c.params.summary, findings, releaseNotes: notes };
    const wt = resolve(c.ctx.repoRoot, fr.worktreePath);
    try { if (existsSync(wt)) removeWorktree(c.ctx.repoRoot, wt); } catch { /* the verdict stands; a leftover worktree is replaced on the next round */ }
    const count = (s: string) => findings.filter((f) => f.severity === s).length;
    appendAction(c.ctx.paths, { at: c.now, action: "core.feature_review_done", agentId: c.agent.id, reason: `feature review round ${fr.round} done`, details: { round: fr.round, findings: { major: count("major"), minor: count("minor") } } });
    const body = `Round ${fr.round}: ${c.params.summary}\n\n${findings.map((f) => `- ${f.id} [${f.severity}] ${f.text} (${f.locations.join(", ") || "no location"})`).join("\n") || "No findings."}${notes.length ? `\n\nRelease notes:\n${notes.map((n: string) => `- ${n}`).join("\n")}` : ""}`;
    return {
      ok: true, result: { findingIds: findings.map((f) => f.id) },
      run: { ...c.run, featureReviews: c.run.featureReviews!.map((r) => (r === fr ? done : r)) },
      effects: [
        { type: "board", packageId: BOARD, entry: { at: c.now, author: "featureReviewer", kind: "verdict", body } },
        { type: "terminateAgents", agentIds: [c.agent.id] },
        { type: "wakeSupervisor", reason: `Feature review round ${fr.round} is done: ${count("major")} major, ${count("minor")} minor finding(s)${findings.length ? `: ${findings.map((f) => f.id).join(", ")}. Resolve each with a fix package (plan_packages with fixes) or decide (findingIds)` : ". finish_run when ready"}.` },
      ] as Effect[],
    };
  },
};
