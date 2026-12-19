// Pure state machine for packages, attempts and agents (data-model.md). No I/O, no clock: callers pass `now`.
// Counters are incremented first, then compared: with max=3 the 3rd "changes" verdict / 3rd rejection hits the limit.
import type {
  Agent, AgentState, Attempt, AttemptMode, AttemptPhase, BoardEntry, Finding, MessageKind, Role, Run, WorkPackage,
} from "./types.ts";
import type { ReportEntry } from "./ledger.ts";

export type Effect =
  | { type: "route"; packageId?: string; toRole: Role; kind: MessageKind; body: string }
  | { type: "wakeSupervisor"; reason: string }
  | { type: "terminateAgents"; agentIds: string[] }
  | { type: "board"; packageId: string; entry: BoardEntry };

export type Ok = { ok: true; run: Run; effects: Effect[] };
export type Err = { ok: false; error: string; allowedNext: string[] };
export type Result = Ok | Err;
export type AgentResult = (Ok & { agents: Agent[] }) | Err;

const COMMON = ["board_read", "board_post", "package_status", "request_decision"];
const HOLDER: Partial<Record<AttemptPhase, Role>> = { implementing: "implementor", reviewing: "reviewer", accepting: "acceptor" };
const PHASE_TOOLS: Record<Role, Partial<Record<AttemptPhase, string[]>>> = {
  supervisor: {},
  implementor: { implementing: ["handoff_to_review"] },
  reviewer: { reviewing: ["review_verdict"] },
  acceptor: { accepting: ["acceptance_verdict", "sync_with_base", "complete_package"] },
  featureReviewer: {},
};

export const phaseHolderRole = (phase: AttemptPhase): Role | undefined => HOLDER[phase];
export const currentAttempt = (wp: WorkPackage): Attempt | undefined => wp.attempts.at(-1);
export const activePackageCount = (run: Run): number => run.packages.filter((p) => p.state === "in_progress").length;
export const isReady = (run: Run, wpId: string): boolean => {
  const wp = run.packages.find((p) => p.id === wpId);
  return !!wp && (wp.state === "planned" || wp.state === "failed") &&
    wp.dependsOn.every((d) => run.packages.find((p) => p.id === d)?.state === "merged");
};

/** Tools the given role may call now for this package (shown to agents on rejection). */
export function allowedNext(run: Run, wpId: string, role: Role): string[] {
  const wp = run.packages.find((p) => p.id === wpId);
  if (role === "featureReviewer") return ["feature_review_read", "feature_review_verdict", "request_decision"];
  if (role === "supervisor") {
    if (!wp) return ["plan_packages", "status_report", "list_agents", "log_decision"];
    const base = ["inspect_package", "amend_brief", "log_decision"];
    if (wp.state === "in_progress") return ["fail_attempt", "nudge_agent", "replace_agent", ...base];
    if (wp.state === "failed") return ["start_attempt", "park_package", ...base];
    if (wp.state === "planned") return ["start_attempt", ...base];
    return ["verify_package", "cleanup_package", ...base];
  }
  const att = wp && wp.state === "in_progress" ? currentAttempt(wp) : undefined;
  return att ? [...(PHASE_TOOLS[role][att.phase] ?? []), ...COMMON] : [...COMMON];
}

const err = (error: string, run: Run, wpId: string, role: Role): Err => ({ ok: false, error, allowedNext: allowedNext(run, wpId, role) });
const fmt = (fs: Finding[]) => fs.map((f) => `- [${f.severity}] ${f.text}${f.location ? ` (${f.location})` : ""}`).join("\n");
const entry = (packageId: string, at: string, author: Role, attempt: number, kind: BoardEntry["kind"], body: string): Effect =>
  ({ type: "board", packageId, entry: { at, author, attempt, kind, body } });

type Ctx = { run: Run; wp: WorkPackage; att: Attempt };
/** Clone the run and check the caller holds the current phase (`phase` omitted: any active phase, any role). */
function open(run: Run, wpId: string, role: Role, phase?: AttemptPhase): Ctx | Err {
  const c = structuredClone(run);
  const wp = c.packages.find((p) => p.id === wpId);
  if (!wp) return err(`unknown package ${wpId}`, run, wpId, role);
  const att = currentAttempt(wp);
  if (wp.state !== "in_progress" || !att || att.outcome !== "active") return err(`${wpId} has no active attempt (state ${wp.state})`, run, wpId, role);
  if (phase && (att.phase !== phase || HOLDER[phase] !== role)) {
    return err(`${role} cannot do this in phase ${att.phase} of ${wpId}`, run, wpId, role);
  }
  return { run: c, wp, att };
}
const bad = (x: Ctx | Err): x is Err => "ok" in x;

function fail(x: Ctx, reason: string, now: string): Effect[] {
  const { run, wp, att } = x;
  att.outcome = "failed";
  att.failureReason = reason;
  wp.state = wp.attempts.length >= run.config.maxAttempts ? "parked" : "failed"; // auto-park
  if (wp.state === "parked") wp.finishedAt = now;
  const ids = Object.values(att.agents).filter((id): id is string => !!id);
  return [
    ...(ids.length ? [{ type: "terminateAgents", agentIds: ids } as Effect] : []),
    { type: "wakeSupervisor", reason: `${wp.id} attempt ${att.n} failed: ${reason}${wp.state === "parked" ? " (auto-parked)" : ""}${att.openFindings.length ? `\nOpen findings:\n${fmt(att.openFindings)}` : ""}` },
  ];
}

export function startAttempt(
  run: Run, wpId: string, mode: AttemptMode,
  info: { worktreePath: string; branch: string; baseSha: string; guidance?: string }, now: string,
): Result {
  const c = structuredClone(run);
  const wp = c.packages.find((p) => p.id === wpId);
  if (!wp) return err(`unknown package ${wpId}`, run, wpId, "supervisor");
  const why = !isReady(run, wpId) ? `${wpId} is not ready (state ${wp.state}, dependencies must be merged)`
    : activePackageCount(run) >= run.config.maxParallelPackages ? `capacity reached (${run.config.maxParallelPackages} packages in progress)`
    : wp.attempts.length >= run.config.maxAttempts ? `${wpId} used all ${run.config.maxAttempts} attempts`
    : mode === "continue" && !wp.attempts.length ? `${wpId} has no previous attempt to continue` : "";
  if (why) return err(why, run, wpId, "supervisor");
  const prev = currentAttempt(wp);
  const n = wp.attempts.length + 1;
  wp.attempts.push({
    n, mode, baseShaAtStart: info.baseSha, guidance: info.guidance, phase: "implementing",
    worktreePath: mode === "continue" && prev ? prev.worktreePath : info.worktreePath,
    branch: mode === "continue" && prev ? prev.branch : info.branch,
    reviewCycles: 0, acceptanceRejections: 0, openFindings: [], outcome: "active", agents: {},
  });
  wp.state = "in_progress";
  wp.startedAt ??= now;
  return { ok: true, run: c, effects: [] };
}

export function failAttempt(run: Run, wpId: string, reason: string, now: string): Result {
  const x = open(run, wpId, "supervisor");
  if (bad(x)) return x;
  return { ok: true, run: x.run, effects: fail(x, reason, now) };
}

export function park(run: Run, wpId: string, writeup: string, now: string): Result {
  const c = structuredClone(run);
  const wp = c.packages.find((p) => p.id === wpId);
  if (!wp) return err(`unknown package ${wpId}`, run, wpId, "supervisor");
  if (wp.state !== "failed") return err(`${wpId} is ${wp.state}; only failed packages can be parked`, run, wpId, "supervisor");
  wp.state = "parked";
  wp.parkedWriteup = writeup;
  wp.finishedAt = now;
  return { ok: true, run: c, effects: [] };
}

export function handoff(run: Run, wpId: string, role: Role, summary: string, now: string): Result {
  const x = open(run, wpId, role, "implementing");
  if (bad(x)) return x;
  x.att.phase = "reviewing";
  return { ok: true, run: x.run, effects: [
    entry(wpId, now, role, x.att.n, "handoff", summary),
    { type: "route", packageId: wpId, toRole: "reviewer", kind: "handoff", body: summary },
  ] };
}

export function reviewVerdict(
  run: Run, wpId: string, role: Role,
  v: { verdict: "approve" | "changes"; summary: string; findings?: Finding[]; head: string; requirements?: ReportEntry[] }, now: string,
): Result {
  const x = open(run, wpId, role, "reviewing");
  if (bad(x)) return x;
  const { att } = x;
  const notMet = (v.requirements ?? []).filter((e) => e.status === "not_met")
    .map((e): Finding => ({ severity: "major", text: `[REQ ${e.id}] ${e.reason}` }));
  const findings = [...notMet, ...(v.findings ?? [])];
  if (v.verdict === "changes" && !findings.length) return err("verdict changes requires findings", run, wpId, role);
  att.reviewCycles++;
  att.openFindings = findings;
  // FR-023/024: every finding, minor too, goes back to the Implementor until the cycle limit,
  // so an approval that carries findings is handled as 'changes'.
  const verdict = findings.length ? "changes" : v.verdict;
  const body = `${v.summary}${findings.length ? `\n${fmt(findings)}` : ""}`;
  const label = verdict === v.verdict ? v.verdict : "approve with findings (treated as changes)";
  const effects: Effect[] = [entry(wpId, now, role, att.n, "verdict", `${label}: ${body}`)];
  const toAcceptor = (b: string): Effect => ({ type: "route", packageId: wpId, toRole: "acceptor", kind: "verdict", body: b });
  if (verdict === "approve") {
    att.phase = "accepting";
    att.reviewedSha = v.head;
    effects.push(toAcceptor(body));
  } else if (att.reviewCycles < x.run.config.maxReviewCycles) {
    att.phase = "implementing";
    effects.push({ type: "route", packageId: wpId, toRole: "implementor", kind: "findings", body: fmt(findings) });
  } else if (findings.every((f) => f.severity === "minor")) {
    att.phase = "accepting"; // converted to approval; minors become residual (FR-024)
    att.reviewedSha = v.head;
    effects.push(entry(wpId, now, role, att.n, "residual", fmt(findings)), toAcceptor(`${body}\n(review cycle limit reached; minor findings are residual)`));
  } else {
    return { ok: true, run: x.run, effects: [...effects, ...fail(x, "review cycle limit reached with major findings", now)] };
  }
  return { ok: true, run: x.run, effects };
}

export function acceptanceReject(run: Run, wpId: string, role: Role, summary: string, findings: Finding[], now: string): Result {
  const x = open(run, wpId, role, "accepting");
  if (bad(x)) return x;
  const { att } = x;
  if (!findings.length) return err("reject requires findings", run, wpId, role);
  att.acceptanceRejections++;
  const major = findings.map((f) => ({ ...f, severity: "major" as const }));
  att.openFindings = major;
  const body = `${summary}\n${fmt(major)}`;
  const effects: Effect[] = [entry(wpId, now, role, att.n, "acceptance", `rejected: ${body}`)];
  if (att.acceptanceRejections < x.run.config.maxAcceptanceRejections) {
    att.phase = "implementing";
    effects.push({ type: "route", packageId: wpId, toRole: "implementor", kind: "findings", body });
  } else {
    effects.push(...fail(x, "acceptance rejection limit reached", now));
  }
  return { ok: true, run: x.run, effects };
}

export function syncConflict(run: Run, wpId: string, role: Role, paths: string[], now: string): Result {
  const x = open(run, wpId, role, "accepting");
  if (bad(x)) return x;
  x.att.phase = "implementing";
  delete x.att.reviewedSha;
  delete x.att.acceptedSha;
  const body = `Merging base conflicts in:\n${paths.map((p) => `- ${p}`).join("\n")}`;
  return { ok: true, run: x.run, effects: [
    entry(wpId, now, role, x.att.n, "conflict", body),
    { type: "route", packageId: wpId, toRole: "implementor", kind: "conflict", body },
  ] };
}

/** accepting -> merging -> done. Git preconditions are the caller's job; `head` becomes acceptedSha. */
export function complete(run: Run, wpId: string, role: Role, summary: string, head: string, now: string): Result {
  const x = open(run, wpId, role, "accepting");
  if (bad(x)) return x;
  x.att.acceptedSha = head;
  x.att.phase = "done";
  x.att.outcome = "merged";
  x.wp.state = "merged";
  x.wp.finishedAt = now;
  const ids = Object.values(x.att.agents).filter((id): id is string => !!id);
  return { ok: true, run: x.run, effects: [
    entry(wpId, now, role, x.att.n, "acceptance", summary),
    { type: "terminateAgents", agentIds: ids },
    { type: "wakeSupervisor", reason: `${wpId} merged` },
  ] };
}

// --- agents (the agent list lives outside Run; callers pass and persist it) ---

const live = (a: Agent) => a.state !== "terminated";

export function registerAgent(run: Run, agents: Agent[], agent: Agent): AgentResult {
  const c = structuredClone(run);
  const fail = (m: string): Err => ({ ok: false, error: m, allowedNext: ["list_agents", "replace_agent"] });
  if (agents.some((a) => a.id === agent.id)) return fail(`agent ${agent.id} already registered`);
  if (agent.role === "supervisor") {
    if (agents.some((a) => a.role === "supervisor" && live(a))) return fail("a supervisor is already running");
    c.supervisorAgentId = agent.id;
  } else if (agent.role === "featureReviewer") {
    const fr = c.featureReviews?.find((r) => r.round === agent.round && r.state === "running");
    if (!fr) return fail(`no running feature review round ${agent.round}`);
    if (agents.some((a) => live(a) && a.role === "featureReviewer" && a.round === agent.round)) return fail(`featureReviewer already running for round ${agent.round}`);
    fr.agentId = agent.id;
  } else {
    const att = c.packages.find((p) => p.id === agent.packageId)?.attempts.find((a) => a.n === agent.attempt);
    if (!att) return fail(`unknown package/attempt ${agent.packageId}/${agent.attempt}`);
    if (agents.some((a) => live(a) && a.role === agent.role && a.packageId === agent.packageId && a.attempt === agent.attempt)) {
      return fail(`${agent.role} already running for ${agent.packageId} attempt ${agent.attempt}`);
    }
    att.agents[agent.role] = agent.id;
  }
  return { ok: true, run: c, agents: [...agents, structuredClone(agent)], effects: [] };
}

export function setAgentState(agents: Agent[], id: string, state: AgentState, now: string): Agent[] | Err {
  if (!agents.some((a) => a.id === id)) return { ok: false, error: `unknown agent ${id}`, allowedNext: ["list_agents"] };
  return agents.map((a) => (a.id === id ? { ...a, state, lastActivityAt: now } : a));
}

export function terminateAgent(run: Run, agents: Agent[], id: string, endReason: string, now: string, replacedBy?: string): AgentResult {
  const target = agents.find((a) => a.id === id);
  if (!target) return { ok: false, error: `unknown agent ${id}`, allowedNext: ["list_agents"] };
  const c = structuredClone(run);
  if (c.supervisorAgentId === id) delete c.supervisorAgentId;
  for (const att of c.packages.flatMap((p) => p.attempts)) {
    for (const r of ["implementor", "reviewer", "acceptor"] as const) if (att.agents[r] === id) delete att.agents[r];
  }
  for (const fr of c.featureReviews ?? []) if (fr.state === "running" && fr.agentId === id) delete fr.agentId;
  const next = agents.map((a) => (a.id === id ? { ...a, state: "terminated" as const, endedAt: now, endReason, ...(replacedBy ? { replacedBy } : {}) } : a));
  return { ok: true, run: c, agents: next, effects: [{ type: "terminateAgents", agentIds: [id] }] };
}
