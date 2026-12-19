import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { extractRequirements } from "../../src/core/spec.ts";

const fx = join(import.meta.dirname, "..", "fixtures");
const featureWith = (specFile: string) => {
  const dir = mkdtempSync(join(tmpdir(), "factory-spec-"));
  cpSync(join(fx, specFile), join(dir, "spec.md"));
  return dir;
};

test("extracts FR and SC items, scenarios and contracts from the sample feature", () => {
  const reqs = extractRequirements(join(fx, "sample-001"));
  const by = Object.fromEntries(reqs.map((r) => [r.id, r]));
  assert.equal(by["FR-001"].kind, "functional");
  assert.equal(by["FR-001"].text, "The greeting format is `Hello, <name>!`, default name `world`. Shared by CLI and page.");
  assert.equal(by["FR-004"].text, "The CLI reports problems clearly.\n  - An unknown flag prints a usage line and exits 2.");
  assert.equal(by["SC-002"].kind, "success");
  assert.equal(by["US1-AS2"].kind, "scenario");
  assert.equal(by["US1-AS2"].story, "US1");
  assert.match(by["US1-AS2"].text, /^\*\*Given\*\* no name/);
  assert.equal(by["US3-AS2"].story, "US3"); // no **When**
  assert.match(by["US3-AS2"].text, /^\*\*Given\*\* `node bin\/greet\.js --version`/);
  assert.deepEqual(reqs.filter((r) => r.kind === "contract").map((r) => [r.id, r.text]), [["contracts/cli.md", "CLI contract"], ["contracts/http.md", "HTTP contract"]]);
  assert.equal(reqs.length, 4 + 2 + 6 + 2);
});

test("a duplicate id throws and names the id", () => {
  assert.throws(() => extractRequirements(featureWith("spec-duplicate-id.md")), /FR-002/);
});

test("a spec without identifiers gives no requirements", () => {
  assert.deepEqual(extractRequirements(featureWith("spec-no-ids.md")), []);
});
