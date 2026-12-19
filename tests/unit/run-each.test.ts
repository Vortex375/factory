import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runEach } from "../../src/core/run.ts";
import type { Run } from "../../src/core/types.ts";

function repo(features: Record<string, boolean>) { // name -> has an open task
  const root = mkdtempSync(join(tmpdir(), "run-each-"));
  for (const [name, open] of Object.entries(features)) {
    mkdirSync(join(root, "specs", name), { recursive: true });
    writeFileSync(join(root, "specs", name, "spec.md"), "# spec\n");
    writeFileSync(join(root, "specs", name, "tasks.md"), `- [${open ? " " : "x"}] T001 do it\n`);
  }
  return root;
}
const runner = (outcomes: Record<string, Run["status"]>, ran: string[]) => async (dir: string) => {
  ran.push(dir);
  return { id: dir.split("/").pop(), status: outcomes[dir] ?? "finished" } as Run;
};

test("runEach runs features in order and skips ones with no open tasks", async () => {
  const root = repo({ a: true, b: false, c: true });
  const ran: string[] = [], logs: string[] = [];
  const code = await runEach(root, ["specs/a", "specs/b", "specs/c"], runner({}, ran), (m) => logs.push(m));
  assert.equal(code, 0);
  assert.deepEqual(ran, ["specs/a", "specs/c"]);
  assert.match(logs.join("\n"), /specs\/b: no open tasks, skipping/);
});

test("runEach stops at the first run that does not finish", async () => {
  const root = repo({ a: true, b: true, c: true });
  const ran: string[] = [], logs: string[] = [];
  const code = await runEach(root, ["specs/a", "specs/b", "specs/c"], runner({ "specs/b": "ended_parked" }, ran), (m) => logs.push(m));
  assert.equal(code, 2);
  assert.deepEqual(ran, ["specs/a", "specs/b"]);
  assert.match(logs.join("\n"), /Not started: specs\/c/);
});

test("runEach checks every feature exists before starting any", async () => {
  const root = repo({ a: true });
  const ran: string[] = [];
  await assert.rejects(runEach(root, ["specs/a", "specs/nope"], runner({}, ran)), /specs\/nope\/spec\.md not found/);
  assert.deepEqual(ran, []);
});

test("a single feature is not skipped, so startRun reports why it cannot run", async () => {
  const root = repo({ a: false });
  const ran: string[] = [];
  assert.equal(await runEach(root, ["specs/a"], runner({}, ran)), 0);
  assert.deepEqual(ran, ["specs/a"]);
});
