import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Config, Role } from "./types.ts";

export const DEFAULTS: Omit<Config, "defaultModel"> = {
  maxParallelPackages: 3,
  supervisorIntervalMinutes: 5,
  stuckThresholdMinutes: 10,
  maxReviewCycles: 3,
  maxAcceptanceRejections: 3,
  maxAttempts: 3,
  dashboardPort: 8790,
  t3: {
    providerInstance: "factory-pi",
    endpoint: "http://127.0.0.1:3773/mcp",
    tokenFile: "~/.config/factory/t3-token",
  },
};

type Layer = Partial<Omit<Config, "t3">> & { t3?: Partial<Config["t3"]> };

function merge(base: Layer, over: Layer): Layer {
  return {
    ...base,
    ...over,
    ...(base.models || over.models ? { models: { ...base.models, ...over.models } } : {}),
    ...(base.t3 || over.t3 ? { t3: { ...base.t3, ...over.t3 } } : {}),
  };
}

export function loadConfig(opts: { repoRoot: string; overrides?: Layer }): Config {
  const file = join(opts.repoRoot, ".factory", "config.json");
  const fromFile: Layer = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const c = merge(merge(DEFAULTS, fromFile), opts.overrides ?? {}) as Config;
  if (!c.defaultModel) throw new Error("config: `defaultModel` is required (set it in .factory/config.json or pass --model)");
  const tf = c.t3.tokenFile;
  if (tf === "~" || tf.startsWith("~/")) c.t3.tokenFile = join(homedir(), tf.slice(1));
  return c;
}

export const modelFor = (config: Config, role: Role): string => config.models?.[role] ?? config.defaultModel;

/** FR-093: <repo>/.factory/prompts/<role>.md overrides the built-in prompt. */
export function resolvePrompt(repoRoot: string, role: Role, builtinDir: string): string {
  const custom = join(repoRoot, ".factory", "prompts", `${role}.md`);
  return readFileSync(existsSync(custom) ? custom : join(builtinDir, `${role}.md`), "utf8");
}

/** Model ids from `pi --list-models` (table: provider, model, ...); both `model` and `provider/model` are accepted. */
export function listModels(): string[] {
  const out = execFileSync("pi", ["--list-models"], { encoding: "utf8", timeout: 20_000 });
  return out.split("\n").slice(1).flatMap((l) => { const [p, m] = l.trim().split(/\s+/); return m ? [m, `${p}/${m}`] : []; });
}

/** Throws naming the offending key (`defaultModel`, `models.<role>`) when a model is unknown. */
export function validateModels(config: Config, lister: () => string[] = listModels): void {
  const known = new Set(lister());
  const bad = (key: string, m: string) => { throw new Error(`${key}: unknown model "${m}" (see \`pi --list-models\`)`); };
  if (!known.has(config.defaultModel)) bad("defaultModel", config.defaultModel);
  for (const [role, m] of Object.entries(config.models ?? {})) if (m && !known.has(m)) bad(`models.${role}`, m);
}
