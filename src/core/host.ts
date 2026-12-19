import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";

export type TranscriptView = "messages" | "activity";
export type TranscriptPage = { entries: unknown[]; cursor?: string };
export type ThreadStatus = { alive: boolean; running: boolean; title: string; error?: string; interrupted?: boolean };
export type LaunchOpts = { projectId: string; title: string; model: string; worktreePath?: string; groupId: string };

/** The only interface the core uses to run agents (contracts/session-host.md). */
export interface SessionHost {
  ensureProject(repoRoot: string): Promise<string>;
  ensureGroup(name: string): Promise<string>;
  launch(opts: LaunchOpts): Promise<{ threadId: string; link: string }>;
  send(threadId: string, text: string): Promise<void>;
  status(threadId: string): Promise<ThreadStatus>;
  transcript(threadId: string, view: TranscriptView, cursor?: string): Promise<TranscriptPage>;
  rename(threadId: string, title: string): Promise<void>;
  terminate(threadId: string): Promise<void>;
}

/** Host unreachable or authentication failed. */
export class HostUnavailable extends Error {
  constructor(message = "session host unavailable") {
    super(message);
    this.name = "HostUnavailable";
  }
}

export const T3_TOOLS = {
  projectList: "t3_project_list",
  projectCreate: "t3_project_create",
  launch: "t3_thread_launch",
  send: "t3_thread_send",
  read: "t3_thread_read",
  update: "t3_thread_update",
  interrupt: "t3_thread_interrupt",
  forceStop: "t3_thread_force_stop",
  organize: "t3_thread_organize",
  group: "t3_thread_group",
} as const;

export function readToken(tokenFile: string): string {
  return readFileSync(tokenFile, "utf8").trim();
}

type T3Opts = {
  endpoint: string;
  token: string;
  providerInstance: string;
  repoRoot: string;
  /** Injectable for tests; terminate polls once per second for up to 30 s. */
  delay?: (ms: number) => Promise<void>;
};
type Obj = Record<string, any>;

/** Production SessionHost over T3 Code's MCP endpoint. */
export class T3Host implements SessionHost {
  private o: T3Opts;
  private client?: Client;
  constructor(o: T3Opts) {
    this.o = o;
  }

  /** Single choke point for every T3 tool call. Transport/auth failures -> HostUnavailable. */
  private async call(name: string, args: Obj): Promise<Obj> {
    let res: Obj;
    try {
      if (!this.client) {
        const c = new Client({ name: "factory", version: "0.1.0" });
        await c.connect(
          new StreamableHTTPClientTransport(new URL(this.o.endpoint), {
            requestInit: { headers: { Authorization: `Bearer ${this.o.token}` } },
          }),
        );
        this.client = c;
      }
      res = await this.client.callTool({ name, arguments: args });
    } catch (e) {
      // A JSON-RPC error (unknown tool, bad arguments) is T3 answering, not T3 being down.
      if (e instanceof McpError) throw new Error(`T3 ${name}: ${e.message}`);
      this.client?.close().catch(() => {});
      this.client = undefined;
      throw new HostUnavailable(`T3 ${name}: ${(e as Error).message}`);
    }
    const text = (res.content as Obj[] | undefined)?.find((c) => c.type === "text")?.text ?? "";
    if (res.isError) throw new Error(text || `${name} failed`);
    if (res.structuredContent) return res.structuredContent as Obj;
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { text };
    }
  }

  async ensureProject(repoRoot: string): Promise<string> {
    const find = (r: Obj) =>
      ((r.projects ?? r) as Obj[]).find?.((p) => (p.workspaceRoot ?? p.path ?? p.root) === repoRoot);
    // T3 pages the list (`nextCursor`): a project beyond the first page must still be found, or create fails.
    for (let cursor: unknown, pages = 0; pages < 100; pages++) {
      const r = await this.call(T3_TOOLS.projectList, cursor ? { cursor } : {});
      const hit = find(r);
      if (hit) return hit.projectId ?? hit.id;
      if (!(cursor = r.nextCursor)) break;
    }
    const r = await this.call(T3_TOOLS.projectCreate, { workspaceRoot: repoRoot, title: repoRoot.split("/").filter(Boolean).pop() });
    const p = r.project ?? r;
    return p.projectId ?? p.id;
  }

  // T3 groups are caller-chosen {id, name}; T3 asks for a UUID id. Derive it from the name so a
  // resumed run (same name) lands in the same group. The display name is kept for launch.
  private groups = new Map<string, string>();
  private grouping = true;
  async ensureGroup(name: string): Promise<string> {
    const h = createHash("sha256").update(`factory-group:${name}`).digest("hex");
    const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
    this.groups.set(id, name);
    return id;
  }

  async launch(o: LaunchOpts): Promise<{ threadId: string; link: string }> {
    const root = o.worktreePath === undefined || o.worktreePath === this.o.repoRoot;
    const r = await this.call(T3_TOOLS.launch, {
      projectId: o.projectId,
      title: o.title,
      modelSelection: { instanceId: this.o.providerInstance, model: o.model },
      runtimeMode: "full-access",
      workspaceStrategy: root ? { type: "root" } : { type: "existing_worktree", worktreePath: o.worktreePath },
    });
    // Thread groups are a T3 Labs feature: absent on servers without it, so grouping is best-effort.
    if (this.grouping) {
      try {
        await this.call(T3_TOOLS.group, { threadId: r.threadId, action: "group", group: { id: o.groupId, name: this.groups.get(o.groupId) ?? o.groupId } });
      } catch (e) {
        if (e instanceof HostUnavailable) throw e;
        this.grouping = false;
      }
    }
    return { threadId: r.threadId, link: r.link ?? "" };
  }

  async send(threadId: string, message: string): Promise<void> {
    await this.call(T3_TOOLS.send, { threadId, message, mode: "queue" });
  }

  async status(threadId: string): Promise<ThreadStatus> {
    let r: Obj;
    try {
      r = await this.call(T3_TOOLS.read, { threadId, view: "activity", limit: 1 });
    } catch (e) {
      if (e instanceof HostUnavailable) throw e;
      return { alive: false, running: false, title: "", error: (e as Error).message };
    }
    const t = r.thread ?? r;
    const st = String(t.status ?? t.state ?? "").toLowerCase();
    const bad = /error|fail/.test(st);
    // A killed or interrupted run leaves the thread alive but its turn ended abruptly.
    const interrupted = /interrupt/.test(st);
    const alive = !(t.archived || t.archivedAt || /archived/.test(st) || bad);
    return {
      alive,
      running: alive && /running|working|starting|busy/.test(st),
      title: t.title ?? "",
      ...(bad ? { error: String(t.error ?? st) } : {}),
      ...(interrupted ? { interrupted: true, error: "run interrupted (thread alive; it can be nudged or replaced)" } : {}),
    };
  }

  async transcript(threadId: string, view: TranscriptView, cursor?: string): Promise<TranscriptPage> {
    // T3 pages by item position: `afterPosition` in, `items` + `hasMore` out.
    const r = await this.call(T3_TOOLS.read, { threadId, view, limit: 100, ...(cursor ? { afterPosition: Number(cursor) } : {}) });
    const items = (r.items ?? []) as Obj[];
    const last = items.at(-1)?.position;
    return { entries: items, ...(r.hasMore && last !== undefined ? { cursor: String(last) } : {}) };
  }

  async rename(threadId: string, title: string): Promise<void> {
    await this.call(T3_TOOLS.update, { threadId, action: "rename", title });
  }

  async terminate(threadId: string): Promise<void> {
    const delay = this.o.delay ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    // Idempotent: a thread that is already stopped, archived or gone answers with a T3 error
    // (e.g. thread_not_sendable). Only T3 being unreachable is a real failure.
    const tolerant = (p: Promise<unknown>) => p.catch((e) => { if (e instanceof HostUnavailable) throw e; });
    if (!(await this.status(threadId)).alive) return;
    await tolerant(this.call(T3_TOOLS.interrupt, { threadId }));
    let running = true;
    for (let i = 0; i < 30 && (running = (await this.status(threadId)).running); i++) await delay(1000);
    if (running) {
      // T3 force-stops a specific run.
      const t = (await this.call(T3_TOOLS.read, { threadId, view: "activity", limit: 1 })).thread ?? {};
      const runId = t.activeRunId ?? t.latestRunId;
      if (runId) await tolerant(this.call(T3_TOOLS.forceStop, { threadId, runId }));
    }
    await tolerant(this.call(T3_TOOLS.organize, { threadId, action: "archive" }));
  }

}
