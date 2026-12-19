import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createTempRepo } from "../helpers/git.ts";

const doctor = (config: object) => {
  const repo = createTempRepo();
  mkdirSync(join(repo, ".factory"), { recursive: true });
  writeFileSync(join(repo, ".factory", "config.json"), JSON.stringify(config));
  return spawnSync("node", [join(import.meta.dirname, "..", "..", "src", "cli.ts"), "doctor"], { cwd: repo, encoding: "utf8", timeout: 30000 }).stdout;
};

test("doctor: a configured standards path that does not exist is a failure naming it; a missing verification is only a note", () => {
  const out = doctor({ standards: ["docs/style.md"] });
  assert.match(out, /✗ standards documents exist.*missing: docs\/style\.md/);
  assert.match(out, /· no `verification`/);
});

test("doctor: without standards configured the check passes", () => {
  assert.match(doctor({ verification: "use the staging db" }), /✓ standards documents exist/);
});
