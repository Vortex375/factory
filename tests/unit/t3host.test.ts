import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { HostUnavailable, T3Host, T3_TOOLS } from "../../src/core/host.ts";

async function fake(statusSeq: string[]) {
  const calls: { name: string; args: any }[] = [];
  const mk = () => {
    const s = new McpServer({ name: "fake", version: "1" });
    for (const name of Object.values(T3_TOOLS)) {
      s.registerTool(name, { inputSchema: z.object({}).passthrough() }, async (args: any) => {
        calls.push({ name, args });
        let out: any = {};
        if (name === "t3_thread_launch") out = { threadId: "th1", link: "t3://th1" };
        if (name === "t3_project_list") out = args.cursor === "c2" ? { projects: [{ projectId: "p1", workspaceRoot: "/repo" }] } : { projects: [{ projectId: "p0", workspaceRoot: "/other" }], nextCursor: "c2" }; // T3 pages its list
        if (name === "t3_thread_read") out = args.view === "messages"
          ? { items: args.afterPosition === undefined ? [{ position: 0 }, { position: 3 }] : [{ position: 5 }], hasMore: args.afterPosition === undefined }
          : { thread: { status: statusSeq.shift() ?? "idle", title: "T", activeRunId: "run1" } };
        return { content: [{ type: "text" as const, text: JSON.stringify(out) }] };
      });
    }
    return s;
  };
  const http = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer tok") return void res.writeHead(401).end();
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await mk().connect(t);
    await t.handleRequest(req, res);
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const endpoint = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  return { calls, endpoint, close: () => { http.close(); http.closeAllConnections(); } };
}
const host = (endpoint: string, token = "tok") =>
  new T3Host({ endpoint, token, providerInstance: "pi", repoRoot: "/repo", delay: async () => {} });

test("launch, send, rename, project", async () => {
  const f = await fake([]);
  const h = host(f.endpoint);
  assert.equal(await h.ensureProject("/repo"), "p1"); // found on the second page, not created again
  assert.equal(f.calls.filter((c) => c.name === "t3_project_create").length, 0);
  const base = { projectId: "p1", title: "WP01 - Dev", model: "m", groupId: await h.ensureGroup("Factory · run-1") };
  assert.deepEqual(await h.launch({ ...base, worktreePath: "/repo" }), { threadId: "th1", link: "t3://th1" });
  await h.launch({ ...base, worktreePath: "/wt" });
  const l = f.calls.filter((c) => c.name === "t3_thread_launch");
  assert.deepEqual(l[0].args.workspaceStrategy, { type: "root" });
  assert.deepEqual(l[1].args.workspaceStrategy, { type: "existing_worktree", worktreePath: "/wt" });
  assert.equal(l[0].args.runtimeMode, "full-access");
  assert.deepEqual(l[0].args.modelSelection, { instanceId: "pi", model: "m" });
  assert.equal("message" in l[0].args, false);
  const g = f.calls.filter((c) => c.name === "t3_thread_group");
  assert.equal(g.length, 2);
  assert.equal(g[0].args.action, "group");
  assert.match(g[0].args.group.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(g[0].args.group.name, "Factory · run-1");
  assert.equal(await h.ensureGroup("Factory · run-1"), g[0].args.group.id, "stable across resume");
  await h.send("th1", "hi");
  await h.rename("th1", "New");
  assert.deepEqual(f.calls.find((c) => c.name === "t3_thread_send")!.args, { threadId: "th1", message: "hi", mode: "queue" });
  assert.deepEqual(f.calls.find((c) => c.name === "t3_thread_update")!.args, { threadId: "th1", action: "rename", title: "New" });
  f.close();
});

test("transcript pages by item position (T3 items/hasMore shape)", async () => {
  const f = await fake([]);
  const h = host(f.endpoint);
  const p1 = await h.transcript("th1", "messages");
  assert.deepEqual(p1, { entries: [{ position: 0 }, { position: 3 }], cursor: "3" });
  assert.deepEqual(await h.transcript("th1", "messages", p1.cursor), { entries: [{ position: 5 }] });
  assert.equal(f.calls.at(-1)!.args.afterPosition, 3);
  f.close();
});

test("terminate is a no-op for an already archived thread", async () => {
  const f = await fake(["archived"]);
  await host(f.endpoint).terminate("th1");
  assert.deepEqual(f.calls.map((c) => c.name), ["t3_thread_read"]);
  f.close();
});

test("terminate force-stops a stuck thread then archives", async () => {
  const f = await fake(Array(40).fill("running"));
  await host(f.endpoint).terminate("th1");
  const names = f.calls.map((c) => c.name).filter((n) => n !== "t3_thread_read");
  assert.deepEqual(names, ["t3_thread_interrupt", "t3_thread_force_stop", "t3_thread_organize"]);
  assert.equal(f.calls.find((c) => c.name === "t3_thread_force_stop")!.args.runId, "run1");
  assert.equal(f.calls.at(-1)!.args.action, "archive");
  f.close();
});

test("terminate skips force-stop when thread goes idle", async () => {
  const f = await fake(["running", "idle"]);
  await host(f.endpoint).terminate("th1");
  assert.ok(!f.calls.some((c) => c.name === "t3_thread_force_stop"));
  f.close();
});

test("HostUnavailable on bad token and on server down", async () => {
  const f = await fake([]);
  await assert.rejects(host(f.endpoint, "bad").send("t", "x"), HostUnavailable);
  f.close();
  await assert.rejects(host(f.endpoint).send("t", "x"), HostUnavailable);
});
