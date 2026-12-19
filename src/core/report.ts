// Run end status and the generated sections of report.md (specs/002-verifiable-delivery/data-model.md, contracts/run-folder.md).
import { lastRound, resolution, unresolved } from "./featureReview.ts";
import { requirementStatus } from "./ledger.ts";
import { isReady } from "./machine.ts";
import type { LedgerEntry, Run, RunStatus } from "./types.ts";

type End = Extract<RunStatus, "finished" | "ended_incomplete" | "ended_parked">;

const openTasks = (run: Run) => run.tasks.filter((t) => !t.done && t.openReason);
const openDecisions = (run: Run) => (run.decisions ?? []).filter((d) => d.state === "open");

/** Why the run is not `finished`, one line per reason. */
function reasons(run: Run, ledger: LedgerEntry[]): { status: End; lines: string[] } {
  const pkgs = run.packages;
  const parked = pkgs.filter((p) => p.state === "parked").map((p) => p.id);
  const stuck = !pkgs.every((p) => p.state === "merged") && !pkgs.some((p) => p.state === "in_progress" || isReady(run, p.id));
  if (parked.length || stuck) return { status: "ended_parked", lines: [parked.length ? `parked packages: ${parked.join(", ")}` : "no package can move and not all are merged"] };
  const lines: string[] = [];
  if (openTasks(run).length) lines.push(`${openTasks(run).length} open task(s): ${openTasks(run).map((t) => t.id).join(", ")}`);
  if (openDecisions(run).length) lines.push(`${openDecisions(run).length} open decision request(s): ${openDecisions(run).map((d) => d.id).join(", ")}`);
  const by = new Map<string, string[]>();
  for (const [id, s] of requirementStatus(run, ledger)) if (s !== "met" && s !== "out_of_scope") by.set(s, [...(by.get(s) ?? []), id]);
  for (const [s, ids] of by) lines.push(`${ids.length} requirement(s) ${s.replace("_", " ")}: ${ids.join(", ")}`);
  const last = lastRound(run);
  const majors = unresolved(run).filter((f) => f.severity === "major");
  if (last && last.round >= run.config.maxFeatureReviewRounds && majors.length) {
    lines.push(`${majors.length} unresolved major finding(s) after the last feature review round (${last.round}): ${majors.map((f) => f.id).join(", ")}`);
  }
  return { status: lines.length ? "ended_incomplete" : "finished", lines };
}

export const endStatus = (run: Run, ledger: LedgerEntry[]): End => reasons(run, ledger).status;

const cell = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

/** Sections appended to the Supervisor's narrative; empty ones are left out. */
export function generatedSections(run: Run, ledger: LedgerEntry[], specHashNow: string, standards: string[] = []): string {
  const { status, lines } = reasons(run, ledger);
  const st = requirementStatus(run, ledger);
  const out: string[] = [`## Outcome\n\n${status}${lines.map((l) => `\n- ${l}`).join("")}`];
  const reqs = run.requirements ?? [];
  if (reqs.length) {
    const rows = reqs.map((r) => {
      const l = ledger.findLast((e) => e.requirementId === r.id);
      const pk = run.packages.filter((p) => p.requirementIds?.includes(r.id)).map((p) => p.id).join(", ");
      return `| ${r.id} | ${r.kind} | ${st.get(r.id)} | ${pk} | ${cell(l?.evidence ?? l?.reason).slice(0, 120)} |`;
    });
    out.push(`## Requirements\n\n| id | kind | status | packages | latest evidence or reason |\n|---|---|---|---|---|\n${rows.join("\n")}`);
  }
  const nv = ledger.filter((l) => st.get(l.requirementId) === "not_verifiable" && l.status === "not_verifiable");
  const latest = [...new Map(nv.map((l) => [`${l.requirementId}/${l.packageId}`, l])).values()];
  if (latest.length) out.push(`## Not verified\n\n${latest.map((l) => `- ${l.requirementId} (${l.packageId}, ${l.role}): ${l.reason}`).join("\n")}`);
  if (openTasks(run).length) out.push(`## Open tasks\n\n${openTasks(run).map((t) => `- ${t.id} (${t.packageId}): ${t.openReason} [${t.decisionId}]`).join("\n")}`);
  const decided = (run.decisions ?? []).filter((d) => d.state === "decided");
  if (decided.length) {
    out.push(`## Decisions made by the Supervisor\n\n${decided.map((d) =>
      `- ${d.id} (${d.packageId ?? "run"}): ${d.question}\n  options: ${d.options.join(" / ") || "none"}\n  choice: ${d.choice}\n  reasoning: ${d.reasoning}` +
      `\n  waived: ${d.waiveRequirements.join(", ") || "none"}; open tasks: ${d.allowOpenTasks.join(", ") || "none"}`).join("\n")}`);
  }
  const end = Date.parse(run.endedAt ?? "") || Date.now();
  if (openDecisions(run).length) out.push(`## Open decision requests\n\n${openDecisions(run).map((d) => `- ${d.id} (${d.packageId ?? "run"}): ${d.question} (open ${Math.max(0, Math.round((end - Date.parse(d.raisedAt)) / 60000))} min)`).join("\n")}`);
  if (run.specHash && run.specHash !== specHashNow) out.push("## Spec changed\n\n`spec.md` changed after the run started. The requirements above are the ones snapshotted at the start.");
  const gaps = (run.verification ?? []).filter((e) => e.gaps.length);
  if (gaps.length) {
    out.push(`## Verification gaps\n\n${gaps.map((e) => {
      const d = run.decisions?.find((x) => x.id === e.gapDecisionId);
      return `- ${e.requirementId} (${e.method}): ${e.gaps.join("; ")} - ${d ? `${d.id}: ${d.choice} (${d.reasoning})` : "undecided"}`;
    }).join("\n")}`);
  }
  const rounds = run.featureReviews ?? [];
  if (rounds.length) {
    const block = (r: (typeof rounds)[number]) => `### Round ${r.round}\n\n${r.summary ?? ""}\n\n` +
      (r.findings.map((f) => `- ${f.id} [${f.severity}] ${cell(f.text)} (${f.locations.join(", ") || "no location"}): ${resolution(f)}`).join("\n") || "No findings.");
    const rest = [...unresolved(run)].sort((a, b) => Number(b.severity === "major") - Number(a.severity === "major"));
    out.push(`## Feature review\n\n${rounds.map(block).join("\n\n")}` +
      (rest.length ? `\n\n### Residual (unresolved)\n\n${rest.map((f) => `- ${f.id} [${f.severity}] ${cell(f.text)} (${f.locations.join(", ") || "no location"})`).join("\n")}` : ""));
  }
  const notes = [
    ...run.packages.flatMap((p) => p.attempts.filter((a) => a.releaseNotes).map((a) => `- ${a.releaseNotes} (${p.id} attempt ${a.n})`)),
    ...rounds.flatMap((r) => r.releaseNotes.map((n) => `- ${n} (feature review round ${r.round})`)),
  ];
  if (notes.length) out.push(`## Release notes\n\n${notes.join("\n")}`);
  if (standards.length) out.push(`## Standards documents\n\n${standards.map((s) => `- ${s}`).join("\n")}`);
  return out.join("\n\n") + "\n";
}

/** Counts for the CLI: requirements by derived status, open tasks, and open/decided decision requests. */
export function counts(run: Run, ledger: LedgerEntry[]) {
  const byStatus: Record<string, number> = {};
  for (const s of requirementStatus(run, ledger).values()) byStatus[s] = (byStatus[s] ?? 0) + 1;
  const ds = run.decisions ?? [];
  return { byStatus, openTasks: openTasks(run).length, openDecisions: ds.filter((d) => d.state === "open").length, decided: ds.filter((d) => d.state === "decided").length };
}
