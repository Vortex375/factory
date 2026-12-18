import { isClean } from "../git.ts";
import { handoff } from "../machine.ts";
import { fromMachine, reject } from "./common.ts";
import type { Handler } from "./common.ts";

export const implementor: Record<string, Handler> = {
  handoff_to_review(c) {
    const r = handoff(c.run, c.wp.id, c.agent.role, c.params.summary, c.now); // phase check first
    if (r.ok && !isClean(c.worktree, { ignore: [".factory/"] })) {
      return reject(c, "worktree has uncommitted changes; commit everything, then hand off again");
    }
    return fromMachine(r);
  },
};
