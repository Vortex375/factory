import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/** Write files (path -> content) and commit them; returns the new HEAD sha. */
export function commitFiles(repo: string, files: Record<string, string>, message = "commit"): string {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), c);
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

/** Temp repo on branch "main" with an initial commit; optionally copies fixtureDir into it. */
export function createTempRepo(opts: { fixtureDir?: string } = {}): string {
  const repo = mkdtempSync(join(tmpdir(), "factory-repo-"));
  git(repo, "init", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "commit.gpgsign", "false");
  if (opts.fixtureDir) cpSync(opts.fixtureDir, repo, { recursive: true });
  git(repo, "add", "-A");
  git(repo, "commit", "--allow-empty", "-m", "initial");
  return repo;
}
