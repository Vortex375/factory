import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPaths, saveState, loadState, appendAction, appendMessage, readJsonl, createBoard, appendBoardEntry, readBoard, loadSnapshot, onChange } from "../../src/core/store.ts";
import type { Run, Message } from "../../src/core/types.ts";

const mk = () => runPaths(mkdtempSync(join(tmpdir(), "store-")), "001-x");
const run = { id: "001-x", status: "running" } as Run;

test("atomic write: leftover tmp from a crash does not corrupt state", () => {
  const p = mk();
  saveState(p, run);
  writeFileSync(p.state + ".tmp", '{"id": "half-writ');
  assert.equal(loadState(p).id, "001-x");
  saveState(p, { ...run, status: "stopped" });
  assert.equal(loadState(p).status, "stopped");
});

test("jsonl roundtrip and onChange", () => {
  const p = mk();
  const seen: string[] = [];
  const off = onChange((f) => seen.push(f));
  appendAction(p, { at: "t1", action: "a", reason: "r" });
  appendAction(p, { at: "t2", action: "b", reason: "r", details: { x: 1 } });
  const m = { id: "m1", at: "t", body: "hi" } as Message;
  appendMessage(p, m);
  off();
  appendMessage(p, m);
  assert.deepEqual(readJsonl(p.actions).map((a: any) => a.action), ["a", "b"]);
  assert.deepEqual(readJsonl(p.messages), [m, m]);
  assert.deepEqual(seen, [p.actions, p.actions, p.messages]);
});

test("boards append in order, documented format", () => {
  const p = mk();
  createBoard(p, "WP03", "Title", "Brief text");
  appendBoardEntry(p, "WP03", { at: "2026-12-17T22:41:05Z", author: "reviewer", attempt: 1, kind: "findings", body: "- **major** — src/x.ts:42 — bad" });
  appendBoardEntry(p, "WP03", { at: "2026-12-17T22:42:00Z", author: "supervisor", kind: "note", body: "ok" });
  assert.equal(
    readBoard(p, "WP03"),
    "# WP03 — Title\n\nBrief text\n\n---\n### 2026-12-17T22:41:05Z · Reviewer · attempt 1 · findings\n- **major** — src/x.ts:42 — bad\n### 2026-12-17T22:42:00Z · Supervisor · note\nok\n",
  );
  saveState(p, run);
  const s = loadSnapshot(p);
  assert.equal(s.run.id, "001-x");
  assert.deepEqual(Object.keys(s.boards), ["WP03"]);
  assert.equal(readFileSync(p.board("WP03"), "utf8"), s.boards.WP03);
});
