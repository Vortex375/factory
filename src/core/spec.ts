import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Requirement } from "./types.ts";

// speckit ids: uppercase prefix, a number, optional lowercase letter for ids inserted later (FR-001, SC-004b, NFR-1).
const ITEM = /^- \*\*([A-Z]{2,}-\d+[a-z]?)\*\*:\s*(.*)$/;
const STORY = /^### User Story (\d+)\b/;
const SCENARIO = /^(\d+)\. (\*\*Given\*\*.*)$/;

/** Requirements of a speckit feature: FR/SC items, acceptance scenarios and one per contract file. Throws on a duplicate id. */
export function extractRequirements(featureDirAbs: string): Requirement[] {
  const out: Requirement[] = [];
  const add = (r: Requirement) => {
    if (out.some((x) => x.id === r.id)) throw new Error(`duplicate requirement id ${r.id} in ${featureDirAbs}/spec.md`);
    out.push(r);
  };
  const lines = readFileSync(join(featureDirAbs, "spec.md"), "utf8").split("\n");
  let story: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const s = STORY.exec(lines[i]);
    if (s) { story = `US${s[1]}`; continue; }
    const item = ITEM.exec(lines[i]);
    if (item) {
      const text = [item[2]];
      while (/^\s+\S/.test(lines[i + 1] ?? "")) text.push(lines[++i].trimEnd()); // indented continuation
      add({ id: item[1], kind: item[1].startsWith("SC-") ? "success" : "functional", text: text.join("\n") });
      continue;
    }
    const sc = story && SCENARIO.exec(lines[i]);
    if (sc) add({ id: `${story}-AS${sc[1]}`, kind: "scenario", text: sc[2].trim(), story });
  }
  const dir = join(featureDirAbs, "contracts");
  if (existsSync(dir)) {
    for (const f of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort()) {
      const heading = /^#+\s+(.+)$/m.exec(readFileSync(join(dir, f), "utf8"))?.[1].trim() ?? f;
      add({ id: `contracts/${f}`, kind: "contract", text: heading });
    }
  }
  return out;
}
