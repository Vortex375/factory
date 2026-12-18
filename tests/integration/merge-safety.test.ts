import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { headSha, mergeIntoBase } from "../../src/core/git.ts";
import { setupRun } from "../helpers/run-setup.ts";
import { commitFiles, git } from "../helpers/git.ts";

const failed = (r: any) => r.error as string;

test("complete_package merges --no-ff, checks off tasks, wakes the supervisor", async () => {
  const s = await setupRun();
  await s.toAccepting();
  const r: any = await s.complete();
  assert.equal(r.ok, true);
  assert.equal(git(s.repo, "rev-parse", "HEAD"), r.mergeSha);
  assert.equal(git(s.repo, "log", "-1", "--format=%s"), "factory: merge WP01 (T001–T003)");
  assert.equal(git(s.repo, "rev-list", "--parents", "-1", "HEAD").split(" ").length, 3);
  assert.match(readFileSync(join(s.repo, "specs/f/tasks.md"), "utf8"), /- \[x\] T001[^]*- \[x\] T003/);
  assert.equal(s.state.run.packages[0].state, "merged");
  assert.ok(s.state.run.tasks.every((t) => t.done));
  assert.match(s.board(), /Evidence:\nran npm test/);
  assert.ok(s.msgs().some((m) => m.to.role === "supervisor" && m.kind === "event" && /WP01 merged/.test(m.body)));
});

test("precondition 1: acceptedSha must equal HEAD", async () => {
  const s = await setupRun();
  await s.toAccepting();
  const m = { repoRoot: s.repo, worktree: s.wt, branch: s.att().branch, baseBranch: "main", reviewedSha: s.att().reviewedSha,
    tasksPath: "specs/f/tasks.md", taskIds: ["T001"], wpId: "WP01" };
  const r: any = mergeIntoBase({ ...m, acceptedSha: s.att().reviewedSha === headSha(s.wt) ? "0".repeat(40) : s.att().reviewedSha });
  assert.equal(r.failed, 1);
  assert.equal((mergeIntoBase({ ...m, acceptedSha: undefined }) as any).failed, 1);
});

test("precondition 2: base moved on -> rejected; sync keeps the review approval (R9) and then merges", async () => {
  const s = await setupRun();
  await s.toAccepting();
  const reviewed = s.att().reviewedSha;
  commitFiles(s.repo, { "other.txt": "x\n" }, "base moves");
  const r = await s.complete();
  assert.equal(r.ok, false);
  assert.match(failed(r), /precondition 2/);
  assert.equal(s.att().phase, "accepting");
  const sync: any = await s.call("acceptor", "sync_with_base");
  assert.ok(sync.ok && sync.merged);
  assert.equal(s.att().phase, "accepting");
  assert.equal(s.att().reviewedSha, reviewed); // clean base merge keeps the approval
  assert.equal((await s.call("acceptor", "sync_with_base") as any).upToDate, true);
  assert.equal((await s.complete()).ok, true);
});

test("precondition 3: any commit after the review voids it", async () => {
  const s = await setupRun();
  await s.toAccepting();
  s.commit({ "late.txt": "sneaky\n" });
  const r = await s.complete();
  assert.equal(r.ok, false);
  assert.match(failed(r), /precondition 3/);
  assert.equal(s.att().phase, "accepting");
  assert.equal(s.state.run.packages[0].state, "in_progress");
  // a commit hidden behind a clean base sync is still caught
  commitFiles(s.repo, { "other.txt": "x\n" }, "base moves");
  await s.call("acceptor", "sync_with_base");
  assert.match(failed(await s.complete()), /precondition 3/);
});

test("precondition 3: a hand-made merge with conflict resolution is not a clean base sync", async () => {
  const s = await setupRun();
  await s.toAccepting();
  commitFiles(s.repo, { "a.txt": "base\n" }, "base edits a");
  commitFiles(s.wt, { "a.txt": "branch\n" }, "branch edits a");
  try { git(s.wt, "merge", "--no-edit", "main"); } catch { /* conflict expected */ }
  commitFiles(s.wt, { "a.txt": "resolved\n" }, "resolve");
  const r = await s.complete();
  assert.match(failed(r), /precondition 3/);
});

test("precondition 4: dirty checkout pauses merging and notifies the supervisor", async () => {
  const s = await setupRun();
  await s.toAccepting();
  s.write("scratch.txt", "user work");
  const r = await s.complete();
  assert.equal(r.ok, false);
  assert.match(failed(r), /precondition 4/);
  assert.equal(s.att().phase, "accepting");
  assert.ok(s.msgs().some((m) => m.to.role === "supervisor" && /paused/.test(m.body)));
  assert.equal(readFileSync(join(s.repo, "scratch.txt"), "utf8"), "user work"); // never discarded
  rmSync(join(s.repo, "scratch.txt"));
  git(s.repo, "checkout", "-q", "-b", "other");
  const r2 = await s.complete();
  assert.match(failed(r2), /precondition 4.*other/);
  git(s.repo, "checkout", "-q", "main");
  assert.equal((await s.complete()).ok, true);
});

test("sync_with_base conflict clears approvals and returns the package to implementing", async () => {
  const s = await setupRun();
  commitFiles(s.wt, { "a.txt": "branch\n" }, "branch edits a");
  await s.call("implementor", "handoff_to_review", { summary: "done" });
  await s.call("reviewer", "review_verdict", { verdict: "approve", summary: "ok" });
  assert.ok(s.att().reviewedSha);
  commitFiles(s.repo, { "a.txt": "base\n" }, "base edits a");
  const r: any = await s.call("acceptor", "sync_with_base");
  assert.deepEqual(r.conflicts, ["a.txt"]);
  assert.equal(s.att().phase, "implementing");
  assert.equal(s.att().reviewedSha, undefined);
  assert.equal(s.att().acceptedSha, undefined);
  assert.equal(git(s.wt, "status", "--porcelain"), ""); // merge aborted
  const toImpl = s.host.threads.get(s.idOf("implementor"))!.messages.at(-1)!;
  assert.match(toImpl, /a\.txt/);
  assert.match(s.board(), /conflict/);
});
