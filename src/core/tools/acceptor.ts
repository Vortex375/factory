import { mergeIntoBase, syncWithBase } from "../git.ts";
import { acceptanceReject, complete, syncConflict } from "../machine.ts";
import type { Effect } from "../machine.ts";
import { headSha } from "../git.ts";
import type { Finding } from "../types.ts";
import { fromMachine, reject } from "./common.ts";
import type { Handler } from "./common.ts";

export const acceptor: Record<string, Handler> = {
  acceptance_verdict(c) {
    const fs: any[] = c.params.findings;
    if (!Array.isArray(fs) || fs.some((f) => !f?.text)) return reject(c, "each finding needs text");
    const findings: Finding[] = fs.map((f) => ({ severity: "major", text: f.text, ...(f.steps ? { location: f.steps } : {}) }));
    return fromMachine(acceptanceReject(c.run, c.wp.id, c.agent.role, c.params.summary, findings, c.now));
  },

  sync_with_base(c) {
    if (c.att.phase !== "accepting") return reject(c, `acceptor cannot sync in phase ${c.att.phase} of ${c.wp.id}`);
    const s = syncWithBase(c.worktree, c.run.baseBranch);
    if ("conflicts" in s) return fromMachine(syncConflict(c.run, c.wp.id, c.agent.role, s.conflicts, c.now), s);
    return { ok: true, result: s }; // clean sync keeps the review approval (R9)
  },

  async complete_package(c) {
    const { summary, evidence, uiTesting, notApplicableReason } = c.params;
    if (uiTesting === "not_applicable" && !notApplicableReason?.trim()) return reject(c, "notApplicableReason is required when uiTesting is not_applicable");
    const body = `${summary}\n\nUI testing: ${uiTesting}${notApplicableReason ? ` (${notApplicableReason})` : ""}\n\nEvidence:\n${evidence}`;
    const head = headSha(c.worktree);
    const r = complete(c.run, c.wp.id, c.agent.role, body, head, c.now);
    if (!r.ok) return r;
    const m = await c.ctx.mergeLock(() => mergeIntoBase({
      repoRoot: c.ctx.repoRoot, worktree: c.worktree, branch: c.att.branch, baseBranch: c.run.baseBranch,
      reviewedSha: c.att.reviewedSha, acceptedSha: head,
      tasksPath: `${c.run.featureDir}/tasks.md`, taskIds: c.wp.taskIds, wpId: c.wp.id,
    }));
    if ("failed" in m) {
      const error = `merge precondition ${m.failed} failed: ${m.detail}`;
      const effects: Effect[] = m.failed === 4
        ? [{ type: "wakeSupervisor", reason: `Merging of ${c.wp.id} is paused: ${m.detail}. Fix the checkout (stash or commit your changes, switch to ${c.run.baseBranch}); the Acceptor can then retry complete_package.` }]
        : [];
      return reject(c, error, effects);
    }
    const done = new Set(c.wp.taskIds);
    r.run.tasks = r.run.tasks.map((t) => (done.has(t.id) ? { ...t, done: true } : t));
    return { ok: true, run: r.run, effects: r.effects, result: m };
  },
};
