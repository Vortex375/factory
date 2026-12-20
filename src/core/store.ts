import { appendFileSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync, existsSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DEFAULTS } from "./config.ts";
import type { BoardEntry, LedgerEntry, Message, Run, SupervisorAction } from "./types.ts";

export function runPaths(repoRoot: string, runId: string) {
  const dir = join(repoRoot, ".factory", runId);
  return {
    dir,
    state: join(dir, "state.json"),
    actions: join(dir, "actions.jsonl"),
    messages: join(dir, "messages.jsonl"),
    boards: join(dir, "boards"),
    board: (wp: string) => join(dir, "boards", `${wp}.md`),
    ledger: join(dir, "ledger.jsonl"),
    report: join(dir, "report.md"),
    pid: join(dir, "core.pid"),
    // unix socket paths cap at ~104 bytes (EINVAL); deep worktree paths blow that, so keep it short, outside the repo
    sock: join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), `factory-${createHash("sha1").update(dir).digest("hex").slice(0, 12)}.sock`),
    worktrees: join(dir, "worktrees"),
  };
}
export type RunPaths = ReturnType<typeof runPaths>;

// ponytail: single global listener list; the dashboard subscribes later.
const listeners: Array<(file: string) => void> = [];
export function onChange(fn: (file: string) => void): () => void {
  listeners.push(fn);
  return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
}
const notify = (file: string) => { for (const fn of [...listeners]) fn(file); };

/** Atomic write: tmp file, fsync, rename. */
export function writeFileAtomic(file: string, data: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

export function writeJsonAtomic(file: string, value: unknown): void {
  writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");
}

export function loadState(p: RunPaths): Run {
  const run = JSON.parse(readFileSync(p.state, "utf8")) as Run;
  // state.json from before specs 002 and 003
  return {
    ...run, requirements: run.requirements ?? [], outOfScope: run.outOfScope ?? [], decisions: run.decisions ?? [],
    featureReviews: run.featureReviews ?? [], verification: run.verification ?? [],
    config: run.config && { ...run.config, maxFeatureReviewRounds: run.config.maxFeatureReviewRounds ?? DEFAULTS.maxFeatureReviewRounds },
  };
}

export function saveState(p: RunPaths, run: Run): void {
  writeJsonAtomic(p.state, run);
  notify(p.state);
}

function appendJsonl(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(value) + "\n");
  notify(file);
}

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
}

export const appendAction = (p: RunPaths, a: SupervisorAction) => appendJsonl(p.actions, a);
export const appendLedgerEntry = (p: RunPaths, e: LedgerEntry) => appendJsonl(p.ledger, e);
export const appendMessage = (p: RunPaths, m: Message) => appendJsonl(p.messages, m);

export function createBoard(p: RunPaths, wp: string, title: string, brief: string): void {
  mkdirSync(p.boards, { recursive: true });
  writeFileAtomic(p.board(wp), `# ${wp} — ${title}\n\n${brief}\n\n---\n`);
  notify(p.board(wp));
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function appendBoardEntry(p: RunPaths, wp: string, e: BoardEntry): void {
  const head = [e.at, cap(e.author), ...(e.attempt !== undefined ? [`attempt ${e.attempt}`] : []), e.kind].join(" · ");
  appendFileSync(p.board(wp), `### ${head}\n${e.body.trimEnd()}\n`);
  notify(p.board(wp));
}

export function readBoard(p: RunPaths, wp: string): string {
  return readFileSync(p.board(wp), "utf8");
}

/** Read-only view of a run for `factory status` and the dashboard. */
export function loadSnapshot(p: RunPaths) {
  return {
    run: loadState(p),
    actions: readJsonl<SupervisorAction>(p.actions),
    messages: readJsonl<Message>(p.messages),
    boards: Object.fromEntries(
      existsSync(p.boards)
        ? readdirSync(p.boards).filter((f) => f.endsWith(".md")).map((f) => [f.slice(0, -3), readFileSync(join(p.boards, f), "utf8")])
        : [],
    ) as Record<string, string>,
  };
}
