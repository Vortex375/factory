import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeClock } from "../helpers/clock.ts";
import { commitFiles, createTempRepo, git } from "../helpers/git.ts";

test("fake clock fires timers on advance", () => {
  const c = createFakeClock(1000);
  let n = 0;
  c.setTimeout(() => n += 10, 50);
  const iv = c.setInterval(() => n++, 20);
  c.advance(60);
  assert.equal(n, 13);
  assert.equal(c.now(), 1060);
  c.clearInterval(iv);
  c.advance(100);
  assert.equal(n, 13);
});

test("temp repo is on main with commits", () => {
  const r = createTempRepo();
  assert.equal(git(r, "branch", "--show-current"), "main");
  commitFiles(r, { "a/b.txt": "x" });
  assert.equal(git(r, "rev-list", "--count", "HEAD"), "2");
});

import { ROLE_TOOLS, TOOLS } from "../../src/core/schemas.ts";
test("every role tool has a schema; supervisor tools require reason", () => {
  for (const names of Object.values(ROLE_TOOLS)) for (const n of names) assert.ok(TOOLS[n], n);
  for (const n of ROLE_TOOLS.supervisor.filter((x) => x !== "request_decision")) assert.ok((TOOLS[n].parameters.required as string[]).includes("reason"), n);
});
