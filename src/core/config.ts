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
  maxFeatureReviewRounds: 2,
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
  if (!Number.isInteger(c.maxFeatureReviewRounds) || c.maxFeatureReviewRounds < 1) {
    throw new Error(`config: maxFeatureReviewRounds must be an integer >= 1 (got ${c.maxFeatureReviewRounds})`);
  }
  const tf = c.t3.tokenFile;
  if (tf === "~" || tf.startsWith("~/")) c.t3.tokenFile = join(homedir(), tf.slice(1));
  return c;
}

export const modelFor = (config: Config, role: Role): string =>
  config.models?.[role] ?? (role === "featureReviewer" ? config.models?.reviewer : undefined) ?? config.defaultModel;

const STANDARDS_CANDIDATES = [
  "AGENTS.md", "CLAUDE.md", "CONTEXT.md", "GLOSSARY.md", "CONTRIBUTING.md", "docs/CONTRIBUTING.md",
  ".specify/memory/constitution.md", ".github/copilot-instructions.md",
];

/** Repo-relative standards documents: `config.standards` if set, else the existing candidates. */
export const standardsDocs = (repoRoot: string, config: Config): string[] =>
  config.standards ?? STANDARDS_CANDIDATES.filter((f) => existsSync(join(repoRoot, f)));

/** FR-093: <repo>/.factory/prompts/<role>.md overrides the built-in prompt. */
export function resolvePrompt(repoRoot: string, role: Role, builtinDir: string): string {
  const file = (name: string) => {
    const custom = join(repoRoot, ".factory", "prompts", `${name}.md`);
    return readFileSync(existsSync(custom) ? custom : join(builtinDir, `${name}.md`), "utf8");
  };
  // The feature reviewer reviews like a Reviewer, then follows its own checklist; each part is overridable.
  return role === "featureReviewer" ? `${file("reviewer")}\n\n${file("feature-review")}` : file(role);
}

/** Brief sections every agent gets: the verification environment (when set) and the standards documents. */
export const envSections = (repoRoot: string, config: Config): string[] => [
  ...(config.verification ? [`## Verification environment\n${config.verification}`] : []),
  `## Standards documents\n${standardsDocs(repoRoot, config).join("\n") || "none found"}`,
];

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
