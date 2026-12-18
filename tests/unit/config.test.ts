import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, modelFor, resolvePrompt, validateModels, DEFAULTS } from "../../src/core/config.ts";

const repo = () => mkdtempSync(join(tmpdir(), "cfg-"));

test("defaults + overrides, ~ expanded", () => {
  const c = loadConfig({ repoRoot: repo(), overrides: { defaultModel: "m" } });
  assert.equal(c.maxAttempts, 3);
  assert.equal(c.dashboardPort, 8790);
  assert.equal(c.t3.tokenFile, join(homedir(), ".config/factory/t3-token"));
  assert.equal(DEFAULTS.t3.tokenFile.startsWith("~"), true); // not mutated
});

test("file < overrides, deep merge of models and t3", () => {
  const r = repo();
  mkdirSync(join(r, ".factory"));
  writeFileSync(join(r, ".factory/config.json"), JSON.stringify({ defaultModel: "f", maxAttempts: 5, models: { reviewer: "rv", acceptor: "ac" }, t3: { endpoint: "http://x" } }));
  const c = loadConfig({ repoRoot: r, overrides: { models: { reviewer: "cli" }, t3: { providerInstance: "p" } } });
  assert.equal(c.maxAttempts, 5);
  assert.equal(c.defaultModel, "f");
  assert.deepEqual(c.models, { reviewer: "cli", acceptor: "ac" });
  assert.deepEqual([c.t3.endpoint, c.t3.providerInstance], ["http://x", "p"]);
  assert.equal(modelFor(c, "reviewer"), "cli");
  assert.equal(modelFor(c, "supervisor"), "f");
});

test("missing defaultModel throws naming it", () => {
  assert.throws(() => loadConfig({ repoRoot: repo() }), /defaultModel/);
});

test("precedence overrides > file > defaults for every key", () => {
  const r = repo();
  mkdirSync(join(r, ".factory"));
  const keys = { maxParallelPackages: 1, supervisorIntervalMinutes: 2, stuckThresholdMinutes: 3, maxReviewCycles: 4, maxAcceptanceRejections: 5, maxAttempts: 6, dashboardPort: 7 };
  writeFileSync(join(r, ".factory/config.json"), JSON.stringify({ defaultModel: "f", ...keys }));
  const fromFile = loadConfig({ repoRoot: r });
  const cli = Object.fromEntries(Object.keys(keys).map((k) => [k, 90]));
  const fromCli = loadConfig({ repoRoot: r, overrides: { defaultModel: "c", ...cli } });
  for (const [k, n] of Object.entries(keys)) {
    assert.equal((fromFile as any)[k], n);
    assert.notEqual((DEFAULTS as any)[k], n);
    assert.equal((fromCli as any)[k], 90);
  }
  assert.equal(fromCli.defaultModel, "c");
});

test("validateModels names the offending key", () => {
  const lister = () => ["a", "p/b"];
  const c = loadConfig({ repoRoot: repo(), overrides: { defaultModel: "a", models: { reviewer: "b" } } });
  assert.throws(() => validateModels(c, lister), /models\.reviewer: unknown model "b"/);
  assert.doesNotThrow(() => validateModels({ ...c, models: { reviewer: "p/b" } }, lister));
  assert.throws(() => validateModels({ ...c, defaultModel: "zz" }, lister), /defaultModel: unknown model "zz"/);
});

test("repo prompt overrides built-in", () => {
  const r = repo();
  const builtin = join(r, "builtin");
  mkdirSync(builtin);
  writeFileSync(join(builtin, "reviewer.md"), "built-in");
  assert.equal(resolvePrompt(r, "reviewer", builtin), "built-in");
  mkdirSync(join(r, ".factory/prompts"), { recursive: true });
  writeFileSync(join(r, ".factory/prompts/reviewer.md"), "custom");
  assert.equal(resolvePrompt(r, "reviewer", builtin), "custom");
});
