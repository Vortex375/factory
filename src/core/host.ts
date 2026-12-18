import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export type TranscriptView = "messages" | "activity";
export type TranscriptPage = { entries: unknown[]; cursor?: string };
export type ThreadStatus = { alive: boolean; running: boolean; title: string; error?: string };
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
    const hit = find(await this.call(T3_TOOLS.projectList, {}));
    if (hit) return hit.projectId ?? hit.id;
    const r = await this.call(T3_TOOLS.projectCreate, { workspaceRoot: repoRoot, title: repoRoot.split("/").filter(Boolean).pop() });
    const p = r.project ?? r;
    return p.projectId ?? p.id;
  }

  // Groups are caller-chosen ids: a stable slug of the name; the display name is kept for launch.
  private groups = new Map<string, string>();
  async ensureGroup(name: string): Promise<string> {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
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
    await this.call(T3_TOOLS.group, { threadId: r.threadId, group: { id: o.groupId, name: this.groups.get(o.groupId) ?? o.groupId } });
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
    const alive = !(t.archived || t.archivedAt || /archived/.test(st) || bad);
    return {
      alive,
      running: alive && /running|working|starting|busy/.test(st),
      title: t.title ?? "",
      ...(bad ? { error: String(t.error ?? st) } : {}),
    };
  }

  async transcript(threadId: string, view: TranscriptView, cursor?: string): Promise<TranscriptPage> {
    const r = await this.call(T3_TOOLS.read, { threadId, view, ...(cursor ? { cursor } : {}) });
    const next = r.nextCursor ?? r.cursor;
    return { entries: r.messages ?? r.activities ?? r.entries ?? [], ...(next ? { cursor: next } : {}) };
  }

  async rename(threadId: string, title: string): Promise<void> {
    await this.call(T3_TOOLS.update, { threadId, action: "rename", title });
  }

  async terminate(threadId: string): Promise<void> {
    const delay = this.o.delay ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    await this.call(T3_TOOLS.interrupt, { threadId });
    let running = true;
    for (let i = 0; i < 30 && (running = (await this.status(threadId)).running); i++) await delay(1000);
    if (running) await this.call(T3_TOOLS.forceStop, { threadId });
    await this.call(T3_TOOLS.organize, { threadId, action: "archive" });
  }
}
