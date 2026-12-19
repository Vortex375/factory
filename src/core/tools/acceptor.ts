import { mergeIntoBase, syncWithBase } from "../git.ts";
import { appendLedger, toLedger, validateReport } from "../ledger.ts";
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
    const rep = validateReport(c.run, c.wp, c.params.requirements);
    const problems = rep.ok ? [] : [...rep.problems];
    const askable: string[] = []; // fixable by a Supervisor decision
    const notMet = rep.ok ? rep.entries.filter((e) => e.status === "not_met").map((e) => e.id) : [];
    if (notMet.length) askable.push(`requirements not met: ${notMet.join(", ")}`);
    const reported: any[] = Array.isArray(c.params.tasks) ? c.params.tasks : [];
    if (!Array.isArray(c.params.tasks)) problems.push("tasks must be an array covering every task of the package");
    const decisions = (c.run.decisions ?? []).filter((d) => d.state === "decided");
    const open: { id: string; reason: string; decisionId: string }[] = [];
    for (const id of c.wp.taskIds) {
      const t = reported.find((x) => x?.id === id);
      if (!t) { if (Array.isArray(c.params.tasks)) problems.push(`task ${id}: missing from tasks`); continue; }
      if (t.done === true) continue;
      const reason = typeof t.reason === "string" ? t.reason.trim() : "";
      if (!reason) problems.push(`task ${id}: not done needs a reason`);
      const d = decisions.find((x) => x.allowOpenTasks.includes(id));
      if (!d) askable.push(`task ${id} is not done and no decision allows it to stay open`);
      else if (reason) open.push({ id, reason, decisionId: d.id });
    }
    for (const t of reported) if (!c.wp.taskIds.includes(t?.id)) problems.push(`task ${t?.id}: not a task of ${c.wp.id}`);
    if (problems.length || askable.length) {
      const error = [...problems, ...askable].join("; ");
      return askable.length ? { ok: false, error: `${error}; reject with acceptance_verdict, or ask the Supervisor with request_decision`, allowedNext: ["acceptance_verdict", "request_decision"] } : reject(c, error);
    }
    const openIds = new Set(open.map((o) => o.id));
    const ticked = c.wp.taskIds.filter((id) => !openIds.has(id));
    const body = `${summary}\n\nUI testing: ${uiTesting}${notApplicableReason ? ` (${notApplicableReason})` : ""}\n\nEvidence:\n${evidence}`;
    const head = headSha(c.worktree);
    const r = complete(c.run, c.wp.id, c.agent.role, body, head, c.now);
    if (!r.ok) return r;
    const m = await c.ctx.mergeLock(() => mergeIntoBase({
      repoRoot: c.ctx.repoRoot, worktree: c.worktree, branch: c.att.branch, baseBranch: c.run.baseBranch,
      reviewedSha: c.att.reviewedSha, acceptedSha: head,
      tasksPath: `${c.run.featureDir}/tasks.md`, taskIds: ticked, wpId: c.wp.id,
    }));
    if ("failed" in m) {
      const error = `merge precondition ${m.failed} failed: ${m.detail}`;
      const effects: Effect[] = m.failed === 4
        ? [{ type: "wakeSupervisor", reason: `Merging of ${c.wp.id} is paused: ${m.detail}. Fix the checkout (stash or commit your changes, switch to ${c.run.baseBranch}); the Acceptor can then retry complete_package.` }]
        : [];
      return reject(c, error, effects);
    }
    appendLedger(c.ctx.paths, toLedger(rep.ok ? rep.entries : [], c));
    const done = new Set(ticked);
    r.run.tasks = r.run.tasks.map((t) => {
      const o = open.find((x) => x.id === t.id);
      return done.has(t.id) ? { ...t, done: true } : o ? { ...t, openReason: o.reason, decisionId: o.decisionId } : t;
    });
    return { ok: true, run: r.run, effects: r.effects, result: { ...m, ticked, open: [...openIds] } };
  },
};
