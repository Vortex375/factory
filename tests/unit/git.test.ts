import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDetachedWorktree, addWorktree, changedFiles, attemptBranch, branchClash, currentBranch, deleteBranch, ensureExcluded, headSha, isClean, removeWorktree, worktreePath } from "../../src/core/git.ts";
import { commitFiles, createTempRepo, git } from "../helpers/git.ts";

test("ensureExcluded is idempotent", () => {
  const repo = createTempRepo();
  ensureExcluded(repo);
  ensureExcluded(repo);
  const lines = readFileSync(join(repo, ".git/info/exclude"), "utf8").split("\n");
  assert.equal(lines.filter((l) => l === ".factory/").length, 1);
});

test("worktree add/remove and branch delete", () => {
  const repo = createTempRepo();
  assert.equal(worktreePath("r1", "WP01", 2), ".factory/r1/worktrees/WP01-a2");
  const branch = attemptBranch("r1", "WP01", 2);
  assert.equal(branch, "factory/r1/WP01-a2");
  const wt = join(repo, worktreePath("r1", "WP01", 2));
  addWorktree(repo, wt, branch, "main");
  assert.ok(existsSync(wt));
  assert.equal(currentBranch(wt), branch);
  assert.equal(headSha(wt), headSha(repo));
  removeWorktree(repo, wt);
  assert.ok(!existsSync(wt));
  deleteBranch(repo, branch);
  assert.equal(git(repo, "branch", "--list", branch), "");
});

test("isClean ignores .factory and headSha tracks commits", () => {
  const repo = createTempRepo();
  const before = headSha(repo);
  writeFileSync(join(repo, "a.txt"), "x");
  assert.equal(isClean(repo), false);
  assert.equal(isClean(repo, { ignore: [".factory/"] }), false);
  git(repo, "checkout", "-q", "-b", "other");
  const after = commitFiles(repo, { "a.txt": "x" });
  assert.notEqual(before, after);
  assert.equal(headSha(repo), after);
  commitFiles(repo, { ".factory/state.json": "{}" }, "f");
  git(repo, "rm", "-rq", "--cached", ".factory");
  assert.equal(isClean(repo), false);
  assert.equal(isClean(repo, { ignore: [".factory/"] }), true);
});

test("branchClash names a branch that blocks the factory's branch names, and nothing else", () => {
  const repo = createTempRepo();
  commitFiles(repo, { "a.txt": "a\n" }, "base");
  assert.equal(branchClash(repo, "r"), undefined);
  git(repo, "branch", "factory-old");
  addWorktree(repo, join(repo, worktreePath("r", "WP01", 1)), attemptBranch("r", "WP01", 1), "main"); // our own branches are fine
  assert.equal(branchClash(repo, "r"), undefined);
  git(repo, "branch", "factory/other"); // a branch named like another run's id only blocks that run
  assert.equal(branchClash(repo, "r"), undefined);
  assert.equal(branchClash(repo, "other"), "factory/other");
  const fresh = createTempRepo();
  commitFiles(fresh, { "a.txt": "a\n" }, "base");
  git(fresh, "branch", "factory");
  assert.equal(branchClash(fresh, "r"), "factory");
});

test("addDetachedWorktree and changedFiles", () => {
  const repo = createTempRepo();
  const base = headSha(repo);
  const wt = join(repo, ".factory/r1/worktrees/feature-r1");
  addDetachedWorktree(repo, wt, base);
  assert.equal(currentBranch(wt), "HEAD");
  assert.deepEqual(changedFiles(wt, base), []);
  commitFiles(wt, { "a.txt": "x", "d/b.txt": "y" });
  assert.deepEqual(changedFiles(wt, base), ["a.txt", "d/b.txt"]);
});
