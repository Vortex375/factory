import type { Task } from "./types.ts";

const TASK = /^- \[([ xX])\] (T\d+)(.*)$/;
const PHASE = /^## (Phase\b.*)$/;

export function parseTasks(markdown: string): Task[] {
  const tasks: Task[] = [];
  let phase = "";
  for (const line of markdown.split("\n")) {
    const ph = PHASE.exec(line);
    if (ph) { phase = ph[1].trim(); continue; }
    const m = TASK.exec(line);
    if (!m) continue;
    let rest = m[3].trim();
    const parallel = /^\[P\]/.test(rest);
    if (parallel) rest = rest.slice(3).trim();
    const story = /^\[(US\d+)\]/.exec(rest)?.[1];
    if (story) rest = rest.slice(story.length + 2).trim();
    tasks.push({ id: m[2], done: m[1] !== " ", parallel, ...(story ? { story } : {}), phase, text: rest });
  }
  return tasks;
}

export function checkOff(markdown: string, ids: string[]): string {
  const set = new Set(ids);
  return markdown.replace(/^- \[ \] (T\d+)(?!\d)/gm, (all, id) => (set.has(id) ? `- [x] ${id}` : all));
}

export const formatTask = (t: Task): string =>
  `- ${t.id}${t.parallel ? " [P]" : ""}${t.story ? ` [${t.story}]` : ""} ${t.text}${t.phase ? ` (${t.phase})` : ""}`;
