import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTasks, checkOff } from "../../src/core/tasks.ts";

const md = readFileSync(new URL("../fixtures/tasks-sample.md", import.meta.url), "utf8");

test("parses top-level tasks only", () => {
  const t = parseTasks(md);
  const top = md.split("\n").filter((l) => /^- \[[ xX]\] T\d+/.test(l)).length;
  assert.equal(t.length, top);
  const t6 = t.find((x) => x.id === "T006")!;
  assert.equal(t6.done, false);
  assert.equal(t6.parallel, true);
  assert.match(t6.phase, /^Phase 2/);
  assert.match(t6.text, /^Implement the run-folder store/);
  assert.equal(t.find((x) => x.id === "T001")!.done, true);
  assert.ok(t.some((x) => x.story === "US1"));
});

test("small sample: markers and sub-bullets", () => {
  const s = "## Phase 1: A\n- [ ] T001 [P] [US2] Do it\n  - [ ] T999 sub\n- [X] T002 Done\n";
  assert.deepEqual(parseTasks(s), [
    { id: "T001", done: false, parallel: true, story: "US2", phase: "Phase 1: A", text: "Do it" },
    { id: "T002", done: true, parallel: false, phase: "Phase 1: A", text: "Done" },
  ]);
});

test("checkOff changes only the requested lines", () => {
  const out = checkOff(md, ["T006", "T007"]);
  const a = md.split("\n"), b = out.split("\n");
  assert.equal(a.length, b.length);
  const diff = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
  assert.equal(diff.length, 2);
  assert.ok(diff.every(([x, y]) => x.replace("- [ ]", "- [x]") === y));
  assert.equal(checkOff(md, []), md);
});
