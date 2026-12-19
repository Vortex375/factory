import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkOff } from "./tasks.ts";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function worktreePath(run: string, wp: string, n: number): string {
  return `.factory/${run}/worktrees/${wp}-a${n}`;
}
export function attemptBranch(run: string, wp: string, n: number): string {
  return `factory/${run}/${wp}-a${n}`;
}

/** A branch whose name blocks `factory/<run>/...` (git cannot have both `x` and `x/y`), if any. */
export function branchClash(repo: string, run: string): string | undefined {
  const refs = git(repo, "for-each-ref", "--format=%(refname)", "refs/heads/factory", `refs/heads/factory/${run}`).split("\n");
  return refs.map((r) => r.replace(/^refs\/heads\//, "")).find((b) => b === "factory" || b === `factory/${run}`);
}

/** Add `.factory/` to .git/info/exclude (idempotent). */
export function ensureExcluded(repo: string): void {
  const file = join(repo, git(repo, "rev-parse", "--git-path", "info/exclude"));
  const cur = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (cur.split("\n").includes(".factory/")) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, (cur === "" || cur.endsWith("\n") ? "" : "\n") + ".factory/\n");
}

export function addWorktree(repo: string, path: string, branch: string, baseRef: string): void {
  git(repo, "worktree", "add", "-b", branch, path, baseRef);
}
export function addDetachedWorktree(repo: string, path: string, sha: string): void {
  git(repo, "worktree", "add", "--detach", path, sha);
}
/** Files changed on the worktree's HEAD since it diverged from `base`. */
export function changedFiles(worktree: string, base: string): string[] {
  return git(worktree, "diff", "--name-only", `${base}...HEAD`).split("\n").filter(Boolean);
}
/** `<short sha> <subject>` of the `factory: merge` commits in `range`. */
export function mergeCommits(repo: string, range: string): string[] {
  return git(repo, "log", "--format=%h %s", "-E", "--grep=^factory: merge", range).split("\n").filter(Boolean);
}
export function removeWorktree(repo: string, path: string): void {
  git(repo, "worktree", "remove", "--force", path);
}
export function deleteBranch(repo: string, branch: string): void {
  git(repo, "branch", "-D", branch);
}
export function headSha(cwd: string): string {
  return git(cwd, "rev-parse", "HEAD");
}
export function refSha(cwd: string, ref: string): string {
  return git(cwd, "rev-parse", ref);
}
/** Contents of `path` at `ref`. */
export function fileAt(cwd: string, ref: string, path: string): string {
  return git(cwd, "show", `${ref}:${path}`);
}
/** True if `base` has a `factory: merge <wpId>` commit. */
export function hasMergeCommit(repo: string, base: string, wpId: string): boolean {
  return git(repo, "log", base, "--format=%H", "-E", `--grep=^factory: merge ${wpId}( |$)`) !== "";
}
export function currentBranch(repo: string): string {
  return git(repo, "rev-parse", "--abbrev-ref", "HEAD");
}

/** True if `git status --porcelain` shows nothing outside the ignored path prefixes. */
export function isClean(cwd: string, opts: { ignore?: string[] } = {}): boolean {
  const out = execFileSync("git", ["status", "--porcelain", "-z"], { cwd, encoding: "utf8" });
  const ignore = opts.ignore ?? [];
  return out.split("\0").filter(Boolean).every((e) => ignore.some((p) => e.slice(3).startsWith(p)));
}

export function log(cwd: string, base: string): string {
  return git(cwd, "log", "--oneline", `${base}..HEAD`);
}
export function diffStat(cwd: string, base: string): string {
  return git(cwd, "diff", "--stat", `${base}...HEAD`);
}

const ok = (cwd: string, ...args: string[]): boolean => {
  try { git(cwd, ...args); return true; } catch { return false; }
};
const isAncestor = (cwd: string, a: string, b: string) => ok(cwd, "merge-base", "--is-ancestor", a, b);

export type SyncResult = { upToDate: true } | { merged: string } | { conflicts: string[] };

/** Merge `baseBranch` into the worktree's branch. Conflicts are collected, then the merge is aborted. */
export function syncWithBase(worktree: string, baseBranch: string): SyncResult {
  if (isAncestor(worktree, baseBranch, "HEAD")) return { upToDate: true };
  try {
    git(worktree, "merge", "--no-edit", baseBranch);
    return { merged: headSha(worktree) };
  } catch (e) {
    const conflicts = git(worktree, "diff", "--name-only", "--diff-filter=U").split("\n").filter(Boolean);
    ok(worktree, "merge", "--abort");
    if (!conflicts.length) throw e;
    return { conflicts };
  }
}

// ponytail: one process-wide chain; per-repo locks if several runs ever share a process.
let lock: Promise<unknown> = Promise.resolve();
export function withMergeLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = lock.then(fn, fn);
  lock = next.catch(() => {});
  return next;
}

export type MergeInput = {
  repoRoot: string; worktree: string; branch: string; baseBranch: string;
  reviewedSha?: string; acceptedSha?: string; tasksPath: string; taskIds: string[]; wpId: string;
};
/** failed: 1-4 = data-model merge precondition, "merge" = the --no-ff merge itself conflicted. */
export type MergeResult = { mergeSha: string } | { failed: 1 | 2 | 3 | 4 | "merge"; detail: string };

/** Callers hold the merge lock. Checks the four merge preconditions, then merges --no-ff and checks off tasks in one commit. */
export function mergeIntoBase(m: MergeInput): MergeResult {
  const { repoRoot, worktree: wt, baseBranch: base } = m;
  const head = headSha(wt);
  if (!m.acceptedSha || m.acceptedSha !== head) return { failed: 1, detail: `acceptedSha ${m.acceptedSha ?? "(none)"} is not the branch HEAD ${head}` };
  if (!isAncestor(wt, base, "HEAD")) return { failed: 2, detail: `${base} has moved on; run sync_with_base first` };
  if (!m.reviewedSha || !isAncestor(wt, m.reviewedSha, "HEAD")) return { failed: 3, detail: "no review approval for this branch history" };
  // Commits not on base since the review must all be conflict-free merges of base (research R9).
  for (const line of git(wt, "rev-list", "--parents", `${m.reviewedSha}..HEAD`, "--not", base).split("\n").filter(Boolean)) {
    const [sha, p1, p2, ...more] = line.split(" ");
    const clean = p2 && !more.length && isAncestor(wt, p2, base) &&
      (() => { try { return git(wt, "merge-tree", "--write-tree", p1, p2) === git(wt, "rev-parse", `${sha}^{tree}`); } catch { return false; } })();
    if (!clean) return { failed: 3, detail: `commit ${sha.slice(0, 7)} after the review is not a conflict-free merge of ${base}; the work needs a new review` };
  }
  if (currentBranch(repoRoot) !== base) return { failed: 4, detail: `the checkout is on ${currentBranch(repoRoot)}, not ${base}` };
  if (!isClean(repoRoot, { ignore: [".factory/"] })) return { failed: 4, detail: "the checkout has uncommitted changes" };
  if (headSha(repoRoot) === head) return { failed: "merge", detail: "nothing to merge" };
  try {
    git(repoRoot, "merge", "--no-ff", "--no-commit", m.branch);
  } catch (e) {
    ok(repoRoot, "merge", "--abort");
    return { failed: "merge", detail: (e as Error).message };
  }
  try {
    const file = resolve(repoRoot, m.tasksPath);
    writeFileSync(file, checkOff(readFileSync(file, "utf8"), m.taskIds));
    git(repoRoot, "add", file);
    const ids = [...m.taskIds].sort();
    const span = ids.length > 1 ? `${ids[0]}–${ids.at(-1)}` : (ids[0] ?? "");
    git(repoRoot, "commit", "-m", `factory: merge ${m.wpId}${span ? ` (${span})` : ""}`);
  } catch (e) {
    ok(repoRoot, "merge", "--abort");
    throw e;
  }
  return { mergeSha: headSha(repoRoot) };
}
