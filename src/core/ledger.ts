// Requirements ledger (specs/002-verifiable-delivery/data-model.md): report validation, ledger file, derived status.
import { appendLedgerEntry, readJsonl } from "./store.ts";
import type { RunPaths } from "./store.ts";
import type { LedgerEntry, RequirementStatus, Run, WorkPackage } from "./types.ts";

export type ReportEntry = { id: string; status: RequirementStatus; evidence?: string; reason?: string };
export type DerivedStatus = RequirementStatus | "pending" | "out_of_scope" | "waived";

const STATUSES = ["met", "not_met", "not_verifiable"];

/** Ids waived by a decided Decision. */
export const waivedIds = (run: Run): Set<string> =>
  new Set((run.decisions ?? []).filter((d) => d.state === "decided").flatMap((d) => d.waiveRequirements));

/** Requirements the package must report: its assigned ones minus waived ones. */
export const requiredIds = (run: Run, wp: WorkPackage): string[] => {
  const waived = waivedIds(run);
  return (wp.requirementIds ?? []).filter((id) => !waived.has(id));
};

/** The report must hold exactly one entry per required requirement; entries for other assigned (waived) ids are allowed. */
export function validateReport(run: Run, wp: WorkPackage, entries: unknown): { ok: true; entries: ReportEntry[] } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const list = entries === undefined ? [] : Array.isArray(entries) ? entries : (problems.push("requirements must be an array"), []);
  const assigned = new Set(wp.requirementIds ?? []);
  const seen = new Set<string>();
  const out: ReportEntry[] = [];
  for (const e of list) {
    const id = String(e?.id);
    if (!assigned.has(id)) { problems.push(`${id}: not assigned to ${wp.id}`); continue; }
    if (seen.has(id)) { problems.push(`${id}: reported twice`); continue; }
    seen.add(id);
    const evidence = typeof e.evidence === "string" ? e.evidence.trim() : "";
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!STATUSES.includes(e.status)) problems.push(`${id}: status must be one of ${STATUSES.join("|")}`);
    else if (e.status === "met" && evidence.replace(/\s/g, "").length < 10) problems.push(`${id}: met needs evidence of at least 10 characters`);
    else if (e.status !== "met" && !reason) problems.push(`${id}: ${e.status} needs a reason`);
    else out.push({ id, status: e.status, ...(evidence ? { evidence } : {}), ...(reason ? { reason } : {}) });
  }
  const missing = requiredIds(run, wp).filter((id) => !seen.has(id));
  if (missing.length) problems.push(`missing requirements: ${missing.join(", ")}`);
  return problems.length ? { ok: false, problems } : { ok: true, entries: out };
}

export const appendLedger = (p: RunPaths, entries: LedgerEntry[]): void => entries.forEach((e) => appendLedgerEntry(p, e));

export const readLedger = (p: RunPaths): LedgerEntry[] => readJsonl<LedgerEntry>(p.ledger);

/** Status of every requirement, computed from the ledger, packages and decisions; never stored. */
export function requirementStatus(run: Run, ledger: LedgerEntry[]): Map<string, DerivedStatus> {
  const waived = waivedIds(run);
  const out = new Map<string, DerivedStatus>();
  for (const r of run.requirements ?? []) {
    if ((run.outOfScope ?? []).some((o) => o.id === r.id)) { out.set(r.id, "out_of_scope"); continue; }
    if (waived.has(r.id)) { out.set(r.id, "waived"); continue; }
    const per = run.packages.filter((p) => p.requirementIds?.includes(r.id)).map((p): RequirementStatus | undefined => {
      const att = p.attempts.find((a) => a.outcome === "merged");
      return att && ledger.findLast((l) => l.requirementId === r.id && l.packageId === p.id && l.attempt === att.n && l.role === "acceptor")?.status;
    });
    out.set(r.id, !per.length || per.includes(undefined) ? "pending"
      : per.includes("not_met") ? "not_met" : per.includes("not_verifiable") ? "not_verifiable" : "met");
  }
  return out;
}

/** Ledger lines for an accepted report, written by the role and attempt of the call. */
export const toLedger = (entries: ReportEntry[], c: { wp: WorkPackage; att: { n: number }; agent: { role: string }; now: string }): LedgerEntry[] =>
  entries.map((e) => ({ at: c.now, requirementId: e.id, packageId: c.wp.id, attempt: c.att.n, role: c.agent.role as LedgerEntry["role"],
    status: e.status, ...(e.evidence ? { evidence: e.evidence } : {}), ...(e.reason ? { reason: e.reason } : {}) }));
