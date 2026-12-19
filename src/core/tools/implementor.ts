import { isClean } from "../git.ts";
import { handoff } from "../machine.ts";
import { changedOf, fromMachine, reject } from "./common.ts";
import type { Handler } from "./common.ts";

export const implementor: Record<string, Handler> = {
  handoff_to_review(c) {
    const r = handoff(c.run, c.wp.id, c.agent.role, c.params.summary, c.now); // phase check first
    if (r.ok && !isClean(c.worktree, { ignore: [".factory/"] })) {
      return reject(c, "worktree has uncommitted changes; commit everything, then hand off again");
    }
    const notes = typeof c.params.releaseNotes === "string" ? c.params.releaseNotes.trim() : "";
    if (r.ok && notes) r.run.packages.find((p) => p.id === c.wp.id)!.attempts.at(-1)!.releaseNotes = notes;
    if (r.ok) {
      const list = changedOf(c).map((f) => `- ${f.path}${f.planned === false ? " (unplanned)" : ""}`).join("\n");
      const route = r.effects?.find((e) => e.type === "route") as { body: string } | undefined;
      if (route && list) route.body += `\n\nChanged files:\n${list}`;
    }
    return fromMachine(r);
  },
};
