import { headSha } from "../git.ts";
import { reviewVerdict } from "../machine.ts";
import type { Finding } from "../types.ts";
import { fromMachine, reject } from "./common.ts";
import type { Handler } from "./common.ts";

export const reviewer: Record<string, Handler> = {
  review_verdict(c) {
    const fs: any[] = c.params.findings ?? [];
    if (!Array.isArray(fs) || fs.some((f) => !f?.text || !["major", "minor"].includes(f.severity))) {
      return reject(c, "each finding needs text and severity major|minor");
    }
    const findings: Finding[] = fs.map(({ severity, text, location }) => ({ severity, text, ...(location ? { location } : {}) }));
    return fromMachine(reviewVerdict(c.run, c.wp.id, c.agent.role, {
      verdict: c.params.verdict, summary: c.params.summary, findings, head: headSha(c.worktree),
    }, c.now));
  },
};
