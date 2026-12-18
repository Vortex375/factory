// Supervisor tools (contracts/factory-tools.md § Supervisor). Pass `supervisorHandlers` as `extra` to createToolDispatcher.
// Supervisor calls have no package context: c.wp / c.att are undefined, so use `rej` below, not common.reject.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { allowedNext, currentAttempt, failAttempt, isReady, park, startAttempt } from "../machine.ts";
import type { Effect } from "../machine.ts";
import {
  addWorktree, attemptBranch, deleteBranch, diffStat, fileAt, hasMergeCommit, isClean, log, refSha, removeWorktree, worktreePath,
} from "../git.ts";
import { appendBoardEntry, createBoard, readBoard, readJsonl, writeFileAtomic } from "../store.ts";
import { buildStatusReport } from "../watchdog.ts";
import { formatTask, parseTasks } from "../tasks.ts";
import type { Message, Run, SupervisorAction, WorkPackage } from "../types.ts";
import { fromMachine } from "./common.ts";
import type { Call, Handler, Rejection } from "./common.ts";

const rej = (c: Call, error: string, packageId = ""): Rejection =>
  ({ ok: false, error, allowedNext: allowedNext(c.run, packageId, "supervisor") });
const s = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const pkg = (c: Call) => c.run.packages.find((p) => p.id === c.params.packageId);

function cycle(pkgs: { id: string; dependsOn: string[] }[]): string | undefined {
  const deps = new Map(pkgs.map((p) => [p.id, p.dependsOn]));
  const state = new Map<string, 1 | 2>(); // 1 visiting, 2 done
  const visit = (id: string, path: string[]): string | undefined => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) return [...path.slice(path.indexOf(id)), id].join(" -> ");
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) { const r = visit(d, [...path, id]); if (r) return r; }
    state.set(id, 2);
  };
  for (const id of deps.keys()) { const r = visit(id, []); if (r) return r; }
}

function briefFor(run: Run, wp: WorkPackage): string {
  const att = currentAttempt(wp)!;
  const tasks = wp.taskIds.map((id) => run.tasks.find((t) => t.id === id)).filter((t) => !!t).map(formatTask).join("\n");
  return [
    `Package ${wp.id}: ${wp.title} (attempt ${att.n}, ${att.mode})`,
    `Base branch: ${run.baseBranch}`,
    `Worktree: ${att.worktreePath} (branch ${att.branch}). Work only there and commit everything before handoff_to_review.`,
    `## Brief\n${wp.brief}`,
    ...(wp.amendments.length ? [`## Amendments\n${wp.amendments.map((a) => `- ${a.text} (${a.reason})`).join("\n")}`] : []),
    `## Tasks\n${tasks}`,
    ...(att.guidance ? [`## Guidance\n${att.guidance}`] : []),
  ].join("\n\n");
}

export const supervisorHandlers: Record<string, Handler> = {
  status_report: (c) => ({ ok: true, result: buildStatusReport(c.run, c.now, readJsonl<SupervisorAction>(c.ctx.paths.actions)) }),

  list_agents: (c) => ({
    ok: true,
    result: { agents: c.run.agents.filter((a) => c.params.includeTerminated || a.state !== "terminated") },
  }),

  async read_transcript(c) {
    if (!c.run.agents.some((a) => a.id === c.params.agentId)) return rej(c, `unknown agent ${c.params.agentId}`);
    return { ok: true, result: { ...(await c.ctx.router.host.transcript(c.params.agentId, c.params.view, c.params.cursor)) } };
  },

  /** Terminates the agent (if still live) and launches a fresh one in the same role slot; also revives a slot whose agent died. */
  async replace_agent(c) {
    const a = c.run.agents.find((x) => x.id === c.params.agentId);
    if (!a) return rej(c, `unknown agent ${c.params.agentId}`);
    if (a.role === "supervisor") return rej(c, "the Supervisor is replaced by the core, not by this tool");
    const wp = c.run.packages.find((p) => p.id === a.packageId);
    const att = wp?.attempts.find((x) => x.n === a.attempt);
    const slot = att?.agents[a.role as "implementor"];
    if (!wp || !att || att.outcome !== "active" || (slot && slot !== a.id)) return rej(c, `${a.id} is not the ${a.role} of an active attempt`, a.packageId);
    const guidance = String(c.params.guidance);
    appendBoardEntry(c.ctx.paths, wp.id, { at: c.now, author: "supervisor", attempt: att.n, kind: "guidance", body: guidance });
    const m = await c.ctx.router.replace(a.id, "replaced by supervisor", () => c.ctx.router.deliver({
      from: { role: "supervisor", agentId: c.agent.id }, toRole: a.role, packageId: wp.id, attempt: att.n, kind: "guidance",
      body: [`You replace a previous ${a.role} on this attempt; continue its work.`, briefFor(c.ctx.state.run, wp),
        `## Board\n${readBoard(c.ctx.paths, wp.id)}`, `## Guidance from the Supervisor\n${guidance}`].join("\n\n"),
    }));
    return { ok: true, result: { delivery: m.delivery, newAgentId: m.to.agentId } };
  },

  async nudge_agent(c) {
    const a = c.run.agents.find((x) => x.id === c.params.agentId && x.state !== "terminated");
    if (!a || a.role === "supervisor") return rej(c, `${c.params.agentId} is not a live package agent`);
    const m = await c.ctx.router.deliver({
      from: { role: "supervisor", agentId: c.agent.id }, toRole: a.role, packageId: a.packageId, attempt: a.attempt, kind: "nudge", body: String(c.params.message),
    });
    return m.delivery === "rejected" ? rej(c, m.rejectReason ?? "rejected", a.packageId) : { ok: true, result: { delivery: m.delivery } };
  },

  inspect_package(c) {
    const wp = pkg(c);
    if (!wp) return rej(c, `unknown package ${c.params.packageId}`);
    const att = currentAttempt(wp);
    let git: Record<string, unknown> = {};
    const wt = att && resolve(c.ctx.repoRoot, att.worktreePath);
    if (wt && existsSync(wt)) {
      git = { log: log(wt, c.run.baseBranch), diffStat: diffStat(wt, c.run.baseBranch), worktreeClean: isClean(wt, { ignore: [".factory/"] }) };
    }
    return { ok: true, result: { package: wp, board: readBoard(c.ctx.paths, wp.id), ...git } };
  },

  plan_packages(c) {
    const { run } = c;
    const input = c.params.packages as any[];
    const errs: string[] = [];
    const kept = run.packages.filter((p) => p.state !== "planned"); // only planned packages can be re-planned
    const keptTasks = new Set(kept.flatMap((p) => p.taskIds));
    const open = new Set(run.tasks.filter((t) => !t.done && !keptTasks.has(t.id)).map((t) => t.id));
    const ids = new Set<string>(kept.map((p) => p.id));
    const owner = new Map<string, string>();
    const fresh: WorkPackage[] = [];
    for (const p of input) {
      if (!p || typeof p !== "object") { errs.push("each package must be an object"); continue; }
      const at = `package ${p.id}`;
      if (typeof p.id !== "string" || !/^WP\d{2,}$/.test(p.id)) errs.push(`${at}: id must look like WP01`);
      else if (ids.has(p.id)) errs.push(`${at}: duplicate or already started id`);
      else ids.add(p.id);
      for (const k of ["title", "brief", "groupingReason"]) if (!s(p[k])) errs.push(`${at}: ${k} is required`);
      if (!strs(p.taskIds) || !strs(p.dependsOn)) { errs.push(`${at}: taskIds and dependsOn must be string arrays`); continue; }
      for (const t of p.taskIds) {
        if (owner.has(t)) errs.push(`${t} appears in both ${owner.get(t)} and ${p.id}`);
        else if (!open.has(t)) errs.push(`${t} is not an open task available for planning`);
        else owner.set(t, p.id);
      }
      fresh.push({ id: p.id, title: p.title, brief: p.brief, amendments: [], taskIds: p.taskIds, dependsOn: p.dependsOn,
        groupingReason: p.groupingReason, state: "planned", attempts: [] });
    }
    const missing = [...open].filter((t) => !owner.has(t));
    if (missing.length) errs.push(`open tasks not in any package: ${missing.join(", ")}`);
    for (const p of fresh) for (const d of p.dependsOn) if (!ids.has(d)) errs.push(`${p.id}: unknown dependency ${d}`);
    if (!errs.length) { const cy = cycle([...kept, ...fresh]); if (cy) errs.push(`dependency cycle: ${cy}`); }
    if (errs.length) return rej(c, errs.join("; "));

    const packages = [...kept, ...fresh].sort((a, b) => a.id.localeCompare(b.id));
    const pkgOf = new Map(packages.flatMap((p) => p.taskIds.map((t) => [t, p.id] as const)));
    for (const p of fresh) createBoard(c.ctx.paths, p.id, p.title, p.brief);
    return {
      ok: true,
      run: { ...run, packages, tasks: run.tasks.map((t) => ({ ...t, packageId: pkgOf.get(t.id) })) },
      result: { packages: packages.map((p) => p.id) },
    };
  },

  start_attempt(c) {
    const wp = pkg(c);
    if (!wp) return rej(c, `unknown package ${c.params.packageId}`);
    const { mode, guidance } = c.params;
    const n = wp.attempts.length + 1;
    const prev = currentAttempt(wp);
    const abs = resolve(c.ctx.repoRoot, mode === "continue" && prev ? prev.worktreePath : worktreePath(c.run.id, wp.id, n));
    if (mode === "continue" && !existsSync(abs)) return rej(c, `worktree of ${wp.id} attempt ${prev?.n} no longer exists`, wp.id);
    const baseSha = refSha(c.ctx.repoRoot, c.run.baseBranch);
    const r = startAttempt(c.run, wp.id, mode, { worktreePath: abs, branch: attemptBranch(c.run.id, wp.id, n), baseSha, guidance }, c.now);
    if (!r.ok) return r;
    if (mode === "fresh") addWorktree(c.ctx.repoRoot, abs, attemptBranch(c.run.id, wp.id, n), baseSha);
    const after = r.run.packages.find((p) => p.id === wp.id)!;
    const effects: Effect[] = [
      ...(guidance ? [{ type: "board", packageId: wp.id, entry: { at: c.now, author: "supervisor", attempt: n, kind: "guidance", body: guidance } } as Effect] : []),
      { type: "route", packageId: wp.id, toRole: "implementor", kind: "brief", body: briefFor(r.run, after) },
    ];
    return { ok: true, run: r.run, effects, result: { attempt: n, worktree: abs } };
  },

  amend_brief(c) {
    const wp = pkg(c);
    if (!wp) return rej(c, `unknown package ${c.params.packageId}`);
    const text = String(c.params.text);
    const run = { ...c.run, packages: c.run.packages.map((p) => p === wp ? { ...p, amendments: [...p.amendments, { at: c.now, text, reason: String(c.params.reason ?? "") }] } : p) };
    return { ok: true, run, effects: [{ type: "board", packageId: wp.id, entry: { at: c.now, author: "supervisor", kind: "guidance", body: text } }] };
  },

  fail_attempt: (c) => fromMachine(failAttempt(c.run, String(c.params.packageId), String(c.params.reason ?? "failed by supervisor"), c.now)),

  park_package(c) {
    const id = String(c.params.packageId);
    const r = park(c.run, id, String(c.params.writeup), c.now);
    const note = { type: "board", packageId: id, entry: { at: c.now, author: "supervisor", kind: "note", body: `Parked: ${c.params.writeup}` } } as const;
    return r.ok ? { ok: true, run: r.run, effects: [note] } : r;
  },

  verify_package(c) {
    const wp = pkg(c);
    if (!wp) return rej(c, `unknown package ${c.params.packageId}`);
    const { repoRoot, paths } = c.ctx;
    const gaps: string[] = [];
    const att = [...wp.attempts].reverse().find((a) => a.outcome === "merged");
    if (wp.state !== "merged" || !att) gaps.push(`package is ${wp.state}, no merged attempt`);
    if (att) {
      const board = readBoard(paths, wp.id);
      const sent = readJsonl<Message>(paths.messages).some((m) =>
        m.packageId === wp.id && m.attempt === att.n && m.from.role === "implementor" && m.body.startsWith("handoff_to_review"));
      if (!sent) gaps.push("no implementor handoff recorded");
      if (!att.reviewedSha || !board.includes(`Reviewer · attempt ${att.n} · verdict\napprove`) && !board.includes(`Reviewer · attempt ${att.n} · residual`)) {
        gaps.push("no review approval recorded");
      }
      if (!att.acceptedSha || !new RegExp(`Acceptor · attempt ${att.n} · acceptance\\n[\\s\\S]*?Evidence:\\n\\S`).test(board)) {
        gaps.push("no acceptance with evidence recorded");
      }
    }
    if (!hasMergeCommit(repoRoot, c.run.baseBranch, wp.id)) gaps.push(`no "factory: merge ${wp.id}" commit on ${c.run.baseBranch}`);
    const onBase = parseTasks(fileAt(repoRoot, c.run.baseBranch, `${c.run.featureDir}/tasks.md`));
    const unchecked = wp.taskIds.filter((id) => !onBase.find((t) => t.id === id)?.done);
    if (unchecked.length) gaps.push(`tasks not checked off on ${c.run.baseBranch}: ${unchecked.join(", ")}`);
    return { ok: true, result: { pass: !gaps.length, gaps } };
  },

  cleanup_package(c) {
    const wp = pkg(c);
    if (!wp) return rej(c, `unknown package ${c.params.packageId}`);
    if (wp.state === "in_progress") return rej(c, `${wp.id} is in progress; fail_attempt first`, wp.id);
    const { repoRoot } = c.ctx;
    const agentIds = c.run.agents.filter((a) => a.packageId === wp.id && a.state !== "terminated").map((a) => a.id);
    const removed: string[] = [];
    const deleted: string[] = [];
    for (const a of new Map(wp.attempts.map((x) => [x.n, x])).values()) {
      const wt = resolve(repoRoot, a.worktreePath);
      if (existsSync(wt)) { removeWorktree(repoRoot, wt); removed.push(wt); }
      if (wp.state === "merged") { try { deleteBranch(repoRoot, a.branch); deleted.push(a.branch); } catch { /* already gone (continue attempts share one) */ } }
    }
    return {
      ok: true, result: { terminated: agentIds, removedWorktrees: removed, deletedBranches: deleted, branchKept: wp.state !== "merged" },
      effects: agentIds.length ? [{ type: "terminateAgents", agentIds }] : [],
    };
  },

  log_decision(c) {
    const { packageId, text } = c.params;
    if (!packageId) return { ok: true };
    if (!pkg(c)) return rej(c, `unknown package ${packageId}`);
    return { ok: true, effects: [{ type: "board", packageId, entry: { at: c.now, author: "supervisor", kind: "decision", body: text } }] };
  },

  finish_run(c) {
    const { run } = c;
    if (run.status !== "running") return rej(c, `run is ${run.status}`);
    const all = run.packages.length > 0 && run.packages.every((p) => p.state === "merged");
    // "none can move": no package is in progress or ready (failed ones count as ready until parked)
    const canMove = run.packages.some((p) => p.state === "in_progress" || isReady(run, p.id));
    if (!all && (canMove || !run.packages.length)) return rej(c, "packages can still move; finish only when all are merged or none can move");
    writeFileAtomic(c.ctx.paths.report, c.params.report);
    const agentIds = run.agents.filter((a) => a.role !== "supervisor" && a.state !== "terminated").map((a) => a.id);
    return {
      ok: true, result: { status: all ? "finished" : "ended_parked", reportPath: c.ctx.paths.report },
      run: { ...run, status: all ? "finished" : "ended_parked", endedAt: c.now, reportPath: c.ctx.paths.report },
      effects: agentIds.length ? [{ type: "terminateAgents", agentIds }] : [],
    };
  },
};
