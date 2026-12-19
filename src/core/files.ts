// Which changed files a package planned (research.md R7).
const strip = (s: string) => s.replace(/[.,;:!?)\]}"']+$/, "").replace(/^[("'[]+/, "").replace(/:\d+(-\d+)?$/, "");

/** Paths named in free text: backticked tokens, and tokens with a `/` or a file extension. */
export function pathsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/`([^`\s]+)`/g)) out.add(strip(m[1]));
  for (const tok of text.replace(/`[^`]*`/g, " ").split(/\s+/)) {
    const p = strip(tok);
    if (p && (p.includes("/") || /\.[A-Za-z][A-Za-z0-9]{0,4}$/.test(p))) out.add(p);
  }
  out.delete("");
  return [...out];
}

/** Mark each changed file planned when named exactly or under a named folder. No named paths: no marks. */
export function markChanged(changed: string[], named: string[]): { path: string; planned?: boolean }[] {
  if (!named.length) return changed.map((path) => ({ path }));
  const dirs = named.map((n) => n.replace(/\/+$/, ""));
  return changed.map((path) => ({ path, planned: dirs.some((n) => path === n || path.startsWith(`${n}/`)) }));
}
