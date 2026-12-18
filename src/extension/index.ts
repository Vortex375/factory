// pi extension: binds a T3-launched pi session to the factory core over its unix socket.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { TOOLS } from "../core/schemas.ts";

// Minimal local view of the pi extension API (verified against pi 1.8.0 types).
type Handler = (event: any, ctx?: any) => any;
type Pi = {
  on(event: string, handler: Handler): unknown;
  registerTool(tool: Record<string, unknown>): void;
  getActiveTools(): string[];
  setActiveTools(names: string[]): void;
};

const SUPERVISOR_BLOCKED = ["write", "edit", "bash"];
// T3 tools that would let an agent steer threads, projects or merges behind the core's back.
// pi exposes MCP tools as `mcp__<server>__<tool>`, so names are matched without that prefix.
// Sub-agents stay allowed through T3's own delegation (delegate_task / task_*).
const ALL_ROLES_BLOCKED = /^(t3_thread_(launch|send|send_attachments|transfer|handoff|update|organize|interrupt|force_stop|configure|group)|t3_worktree_handoff|t3_project_(create|update|delete|clone)|t3_environment_(link|unlink|preferences_update)|t3_mcp_server_update|t3_theme_set|t3_workflow(_stop)?|t3_queue|create_threads|schedule_task|run_scheduled_task_now|delete_scheduled_task|pull_request_(create|merge|update))$/;
const bare = (name: string) => name.replace(/^mcp__[^_]+(?:-[^_]+)*__/, "");

// pi event -> core event type. ponytail: pi 1.8.0 exposes no auto-retry extension event, so retry_start/retry_end are not forwarded.
const FORWARD: Record<string, string> = {
  agent_start: "agent_start", agent_settled: "agent_settled", tool_execution_start: "tool_start",
  tool_execution_end: "tool_end", message_end: "message_end", session_shutdown: "session_shutdown",
};

type Me = { role: string; systemPrompt: string; tools: string[] };

export default function factory(pi: Pi) {
  const threadId = process.env.T3CODE_THREAD_ID;
  if (!threadId) return;

  let socket: string | undefined;
  let me: Me | undefined;

  const call = (method: string, path: string, body?: unknown): Promise<any> =>
    new Promise((resolve, reject) => {
      const req = request(
        { socketPath: socket, path, method, headers: { "X-Factory-Thread": threadId, "Content-Type": "application/json" } },
        (res) => {
          let data = "";
          res.on("data", (c) => (data += c));
          res.on("end", () => {
            if (!res.statusCode || res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode}`));
            try { resolve(data ? JSON.parse(data) : undefined); } catch (e) { reject(e); }
          });
        },
      );
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });

  // Lazy: the binding record may appear after pi starts. Cached once resolved.
  const resolve = async (): Promise<boolean> => {
    if (me) return true;
    try {
      const state = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state");
      socket = JSON.parse(readFileSync(join(state, "factory", "threads", `${threadId}.json`), "utf8")).socket;
      me = await call("GET", "/v1/me");
      const allowed = new Set(me!.tools);
      pi.setActiveTools([...pi.getActiveTools().filter((n) => !(n in TOOLS) || allowed.has(n)), ...me!.tools.filter((n) => n in TOOLS)]);
      return true;
    } catch {
      me = undefined;
      return false;
    }
  };

  for (const [name, t] of Object.entries(TOOLS)) {
    pi.registerTool({
      name, label: name, description: t.description, parameters: t.parameters,
      defaultActive: false, // active only once /v1/me grants it
      async execute(_id: string, params: unknown) {
        let result: any = { ok: false, error: "factory core unreachable" };
        if (await resolve()) {
          try { result = await call("POST", `/v1/tools/${name}`, params); } catch { /* keep unreachable result */ }
        }
        const text = JSON.stringify(result);
        if (result?.ok === false) throw new Error(text); // pi marks thrown tool errors as isError
        return { content: [{ type: "text", text }], details: result };
      },
    });
  }

  // Activate tools before the first turn: T3 starts pi on the first message, after the core
  // wrote the binding. Activating only in before_agent_start raced T3's own tool selection.
  pi.on("session_start", async () => { await resolve(); });

  pi.on("before_agent_start", async (event) => {
    if (!(await resolve()) || !me!.systemPrompt) return;
    return { systemPrompt: `${event.systemPrompt}\n\n${me!.systemPrompt}` };
  });

  for (const [piEvent, type] of Object.entries(FORWARD)) {
    pi.on(piEvent, (event) => {
      if (!me) return;
      const detail = event?.toolName ? { toolName: event.toolName, isError: event.isError } : event?.message?.role ? { role: event.message.role } : undefined;
      call("POST", "/v1/events", { type, at: new Date().toISOString(), detail }).catch(() => {});
    });
  }

  pi.on("tool_call", async (event) => {
    const name = event.toolName as string;
    const blocked = ALL_ROLES_BLOCKED.test(bare(name)) || (me?.role === "supervisor" && SUPERVISOR_BLOCKED.includes(name));
    if (blocked) return { block: true, reason: `Blocked by the factory: '${name}' is not allowed for ${me?.role ?? "factory"} sessions. Use the factory tools; the core controls threads and the Supervisor does not edit code.` };
  });
}
