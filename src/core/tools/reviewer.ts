import { headSha } from "../git.ts";
import { appendLedger, toLedger, validateReport } from "../ledger.ts";
import { reviewVerdict } from "../machine.ts";
import type { Finding } from "../types.ts";
import { changedOf, fromMachine, reject } from "./common.ts";
import type { Handler } from "./common.ts";

export const reviewer: Record<string, Handler> = {
  review_verdict(c) {
    const fs: any[] = c.params.findings ?? [];
    if (!Array.isArray(fs) || fs.some((f) => !f?.text || !["major", "minor"].includes(f.severity))) {
      return reject(c, "each finding needs text and severity major|minor");
    }
    const findings: Finding[] = fs.map(({ severity, text, location }) => ({ severity, text, ...(location ? { location } : {}) }));
    const rep = validateReport(c.run, c.wp, c.params.requirements);
    if (!rep.ok) return reject(c, rep.problems.join("; "));
    if (c.params.verdict === "approve") {
      const ok = new Set((c.params.unplannedFiles ?? []).filter((u: any) => String(u?.justification ?? "").trim()).map((u: any) => u.path));
      const open = changedOf(c).filter((f) => f.planned === false && !ok.has(f.path) && !findings.some((x) => x.text.includes(f.path))).map((f) => f.path);
      if (open.length) return reject(c, `unplanned files need a justification in unplannedFiles, or a finding that names them: ${open.join(", ")}`);
    }
    const r = reviewVerdict(c.run, c.wp.id, c.agent.role, { verdict: c.params.verdict, summary: c.params.summary, findings, head: headSha(c.worktree), requirements: rep.entries }, c.now);
    if (r.ok) appendLedger(c.ctx.paths, toLedger(rep.entries, c));
    const att = r.ok ? r.run.packages.find((p) => p.id === c.wp.id)!.attempts.at(-1)! : undefined;
    return fromMachine(r, att ? { phase: att.phase, outcome: att.outcome, ...(c.params.verdict === "approve" && findings.length && att.phase === "implementing"
      ? { note: "An approval with findings is handled as 'changes': the findings went back to the Implementor. Only at the last review cycle may minor findings remain." } : {}) } : undefined);
  },
};
