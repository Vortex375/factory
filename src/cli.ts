#!/usr/bin/env node
// factory CLI (contracts/cli.md): login | run | status | stop | doctor
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, validateModels } from "./core/config.ts";
import { branchClash, ensureExcluded } from "./core/git.ts";
import { HostUnavailable, T3Host, readToken } from "./core/host.ts";
import { login } from "./core/login.ts";
import { runEach, startRun } from "./core/run.ts";
import type { RunHandle } from "./core/run.ts";
import { readLedger } from "./core/ledger.ts";
import { unresolved } from "./core/featureReview.ts";
import { counts } from "./core/report.ts";
import { loadSnapshot, loadState, runPaths } from "./core/store.ts";

const HELP = `Usage: factory <command> [options]
  login                  approve the factory in T3 (full access) and save its token
  run <feature-dir>...   start or resume runs, one feature after another (stays in the foreground)
  status [<feature-dir>] show run state from .factory/ (--json for raw state)
  stop [<feature-dir>]   gracefully stop a running core
  doctor                 check the environment
Options: --repo <dir> --json --model <m> --model-supervisor|-implementor|-reviewer|-acceptor <m>
  --max-parallel <n> --interval <min> --stuck <min> --max-review <n> --max-accept <n> --max-attempts <n> --max-feature-review <n> --port <n>`;

const str = { type: "string" } as const;
const { values: v, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    repo: str, json: { type: "boolean" }, help: { type: "boolean", short: "h" }, model: str,
    "model-supervisor": str, "model-implementor": str, "model-reviewer": str, "model-acceptor": str,
    "max-parallel": str, interval: str, stuck: str, "max-review": str, "max-accept": str, "max-attempts": str, "max-feature-review": str, port: str,
  },
});
const [cmd, arg] = positionals;
const repoRoot = resolve(v.repo ?? process.cwd());

const num = (name: keyof typeof v) => {
  if (v[name] === undefined) return {};
  const n = Number(v[name]);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive integer`);
  return n;
};
function overrides() {
  const models = Object.fromEntries((["supervisor", "implementor", "reviewer", "acceptor"] as const)
    .filter((r) => v[`model-${r}`]).map((r) => [r, v[`model-${r}`]]));
  const set = (key: string, flag: keyof typeof v) => (v[flag] === undefined ? {} : { [key]: num(flag) });
  return {
    ...(v.model ? { defaultModel: v.model } : {}), ...(Object.keys(models).length ? { models } : {}),
    ...set("maxParallelPackages", "max-parallel"), ...set("supervisorIntervalMinutes", "interval"), ...set("stuckThresholdMinutes", "stuck"),
    ...set("maxReviewCycles", "max-review"), ...set("maxAcceptanceRejections", "max-accept"), ...set("maxAttempts", "max-attempts"), ...set("maxFeatureReviewRounds", "max-feature-review"),
    ...set("dashboardPort", "port"),
  };
}

/** The run id for status/stop: the arg's basename, else the only run under .factory. */
function runIdOf(): string {
  if (arg) return basename(resolve(repoRoot, arg));
  const dir = join(repoRoot, ".factory");
  const ids = existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, "state.json"))) : [];
  if (ids.length !== 1) throw new Error(ids.length ? `several runs (${ids.join(", ")}); pass a feature dir` : "no run found under .factory/");
  return ids[0];
}

async function run(): Promise<number> {
  const dirs = positionals.slice(1);
  if (!dirs.length) throw new Error("usage: factory run <feature-dir>...");
  const config = loadConfig({ repoRoot, overrides: overrides() });
  validateModels(config);
  const host = new T3Host({ endpoint: config.t3.endpoint, token: readToken(config.t3.tokenFile), providerInstance: config.t3.providerInstance, repoRoot });
  let current: RunHandle | undefined;
  for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => { (current?.stop() ?? Promise.resolve()).then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); }); });
  return runEach(repoRoot, dirs, async (dir) => {
    const h = (current = await startRun({ repoRoot, featureDir: dir, overrides: overrides(), host }));
    const sup = h.state.run.agents.find((a) => a.role === "supervisor");
    console.log(`Run ${h.state.run.id} started`);
    console.log(`Dashboard: ${h.dashboardUrl}`);
    if (sup?.link) console.log(`Supervisor: ${sup.link}`);
    const end = await h.done;
    await h.stop();
    const c = counts(end, readLedger(runPaths(repoRoot, end.id)));
    const part = (n: number | undefined, what: string) => (n ? [`${n} ${what}`] : []);
    const detail = end.status === "ended_incomplete"
      ? ` (${[...part(c.openTasks, "open tasks"), ...part(c.byStatus.not_verifiable, "not verified"), ...part(c.byStatus.waived, "waived"), ...part(c.byStatus.pending, "pending"), ...part(c.openDecisions, "open decisions")].join(", ")})` : "";
    console.log(`Run ${end.id} ${end.status}${detail}`);
    if (end.reportPath) console.log(`Report: ${end.reportPath} (read it for what was delivered and what needs you)`);
    return end;
  });
}

function status(): number {
  const snap = loadSnapshot(runPaths(repoRoot, runIdOf()));
  if (v.json) { console.log(JSON.stringify(snap.run, null, 2)); return 0; }
  const { run } = snap;
  console.log(`Run ${run.id}: ${run.status} (base ${run.baseBranch}, started ${run.startedAt})`);
  for (const p of run.packages) {
    const a = p.attempts.at(-1);
    console.log(`  ${p.id}  ${p.state.padEnd(11)} ${a ? `attempt ${a.n}  ${a.phase.padEnd(12)} review ${a.reviewCycles}  accept-rej ${a.acceptanceRejections}` : ""}  ${p.title}`);
  }
  const c = counts(run, readLedger(runPaths(repoRoot, run.id)));
  if (run.requirements?.length) console.log(`Requirements: ${Object.entries(c.byStatus).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  const fr = run.featureReviews?.at(-1);
  if (fr) console.log(`Feature review: round ${fr.round} of ${run.config.maxFeatureReviewRounds} ${fr.state}${fr.state === "done" ? `, ${fr.findings.length} finding(s), ${unresolved(run).length} unresolved` : ""}`);
  const gaps = (run.verification ?? []).filter((e) => e.gaps.length);
  if (gaps.length) console.log(`Verification gaps: ${gaps.length}, ${gaps.filter((e) => !e.gapDecisionId).length} undecided`);
  console.log(`Open tasks: ${c.openTasks}; decision requests: ${c.openDecisions} open, ${c.decided} decided`);
  const active = run.agents.filter((a) => a.state !== "terminated");
  console.log(`Active agents: ${active.length ? active.map((a) => `${a.title} [${a.state}]`).join(", ") : "none"}`);
  console.log("Last supervisor actions:");
  for (const a of snap.actions.slice(-10)) console.log(`  ${a.at}  ${a.action}${a.packageId ? ` ${a.packageId}` : ""}  ${a.reason}`);
  return 0;
}

async function stop(): Promise<number> {
  const p = runPaths(repoRoot, runIdOf());
  if (!existsSync(p.pid)) throw new Error("no core.pid: the run is not running");
  process.kill(Number(readFileSync(p.pid, "utf8")), "SIGTERM");
  for (let i = 0; i < 60; i++) {
    if (loadState(p).status === "stopped") { console.log("stopped"); return 0; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("timed out after 60 s waiting for the run to stop");
}

async function loginCmd(): Promise<number> {
  // defaultModel is irrelevant to login; satisfy the required-key check.
  const config = loadConfig({ repoRoot: resolve(v.repo ?? "."), overrides: { defaultModel: "unused-by-login" } });
  await login({
    endpoint: config.t3.endpoint, tokenFile: config.t3.tokenFile,
    open: (url) => {
      console.log(`Approve the factory in T3 and choose Full access:\n  ${url}`);
      try { execFileSync("xdg-open", [url], { stdio: "ignore" }); } catch { /* print only */ }
    },
  });
  console.log(`Saved T3 token to ${config.t3.tokenFile}`);
  return 0;
}

async function doctor(): Promise<number> {
  let bad = 0;
  const check = (ok: boolean, name: string, fix = "") => { if (!ok) bad++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${fix}`}`); };
  let config: ReturnType<typeof loadConfig> | undefined;
  try { config = loadConfig({ repoRoot, overrides: { defaultModel: "x", ...overrides() } }); } catch (e) { check(false, "config", (e as Error).message); }
  let piv = "";
  try { piv = execFileSync("pi", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch { /* missing */ }
  const [maj, min] = (/(\d+)\.(\d+)/.exec(piv) ?? []).slice(1).map(Number);
  check(maj > 1 || (maj === 1 && min >= 8), `pi on PATH, version >= 1.8 (${piv || "not found"})`, "install pi >= 1.8");
  if (config) {
    try {
      await new T3Host({ endpoint: config.t3.endpoint, token: readToken(config.t3.tokenFile), providerInstance: config.t3.providerInstance, repoRoot }).status("doctor");
      check(true, `T3 reachable at ${config.t3.endpoint}`);
    } catch (e) {
      check(false, `T3 reachable at ${config.t3.endpoint}`, e instanceof HostUnavailable ? e.message : `cannot read token ${config.t3.tokenFile}: ${(e as Error).message}`);
    }
    try { validateModels(config); check(true, "configured models known to pi"); } catch (e) { check(false, "configured models", (e as Error).message); }
    const missing = (config.standards ?? []).filter((f) => !existsSync(join(repoRoot, f)));
    check(!missing.length, `standards documents exist (${(config.standards ?? []).length ? config.standards!.join(", ") : "auto-detected"})`, `missing: ${missing.join(", ")}`);
    if (!config.verification) console.log("· no `verification` set in config: agents are not told how to verify against real services (optional)");
    check(true, "full-access runtime mode (launch passes runtimeMode full-access)");
    const ext = resolve(import.meta.dirname, "extension", "index.ts");
    let inst: any;
    try { inst = JSON.parse(readFileSync(join(homedir(), ".t3", "userdata", "settings.json"), "utf8")).providerInstances?.[config.t3.providerInstance]; } catch { /* missing */ }
    const snippet = JSON.stringify({ providerInstances: { [config.t3.providerInstance]: { driver: "pi", enabled: true, config: { launchArgs: `-e ${ext}` } } } }, null, 2);
    check(inst?.driver === "pi" && String(inst.config?.launchArgs ?? "").includes(ext),
      `T3 provider instance ${config.t3.providerInstance} (driver pi, loads ${ext})`, `set Launch arguments in T3 Settings → Providers (stored in ~/.t3/userdata/settings.json as):\n${snippet}`);
  }
  try {
    ensureExcluded(repoRoot);
    check(true, "git repository, .factory/ excluded");
    const clash = branchClash(repoRoot, ""); // without a run id: only the plain `factory` branch
    check(!clash, "no branch named 'factory' (it would block the factory's factory/... branches)", `rename it, e.g. git branch -m ${clash} ${clash}-old`);
  } catch { check(false, "git repository", `${repoRoot} is not a git repository`); }
  return bad ? 1 : 0;
}

try {
  if (v.help || !cmd) { console.log(HELP); process.exit(v.help ? 0 : 1); }
  const code = cmd === "login" ? await loginCmd() : cmd === "run" ? await run() : cmd === "status" ? status() : cmd === "stop" ? await stop()
    : cmd === "doctor" ? await doctor() : (() => { throw new Error(`unknown command ${cmd}\n${HELP}`); })();
  process.exit(code);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
