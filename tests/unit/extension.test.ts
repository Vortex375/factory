import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import factory from "../../src/extension/index.ts";
import { TOOLS } from "../../src/core/schemas.ts";

function fakePi(active: string[]) {
  const handlers: Record<string, any> = {};
  const tools: Record<string, any> = {};
  const pi = {
    handlers, tools, active,
    on: (e: string, h: any) => { handlers[e] = h; },
    registerTool: (t: any) => { tools[t.name] = t; },
    getActiveTools: () => pi.active,
    setActiveTools: (n: string[]) => { pi.active = n; },
  };
  return pi;
}

test("unbound thread env: no-op", () => {
  delete process.env.T3CODE_THREAD_ID;
  const pi = fakePi([]);
  factory(pi);
  assert.deepEqual(Object.keys(pi.tools).concat(Object.keys(pi.handlers)), []);
});

test("lazy binding, prompt append, tool forwarding, blocking", async () => {
  const state = mkdtempSync(join(tmpdir(), "ext-"));
  process.env.XDG_STATE_HOME = state;
  process.env.T3CODE_THREAD_ID = "th1";
  const seen: any[] = [];
  const sock = join(state, "core.sock");
  const server = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      seen.push({ m: req.method, u: req.url, h: req.headers["x-factory-thread"], b: b && JSON.parse(b) });
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/me") res.end(JSON.stringify({ role: "supervisor", systemPrompt: "SUP", tools: ["board_read"] }));
      else if (req.url === "/v1/events") { res.statusCode = 204; res.end(); }
      else res.end(JSON.stringify({ ok: req.url !== "/v1/tools/fail", x: 1 }));
    });
  });
  await new Promise<void>((r) => server.listen(sock, r));
  try {
    const pi = fakePi(["read", "bash", "board_post"]);
    factory(pi);
    assert.equal(Object.keys(pi.tools).length, Object.keys(TOOLS).length);

    // before binding record exists: plain pi
    assert.equal(await pi.handlers.before_agent_start({ systemPrompt: "BASE" }), undefined);
    assert.equal(seen.length, 0);
    const unbound = await pi.tools.board_read.execute("1", {}).catch((e: Error) => e.message);
    assert.match(unbound, /factory core unreachable/);

    mkdirSync(join(state, "factory", "threads"), { recursive: true });
    writeFileSync(join(state, "factory", "threads", "th1.json"), JSON.stringify({ socket: sock, runId: "r" }));
    const r = await pi.handlers.before_agent_start({ systemPrompt: "BASE" });
    assert.equal(r.systemPrompt, "BASE\n\nSUP");
    assert.deepEqual(pi.active.sort(), ["bash", "board_read", "read"]);
    assert.equal(seen[0].h, "th1");

    const out = await pi.tools.board_read.execute("2", { a: 1 });
    assert.deepEqual(JSON.parse(out.content[0].text), { ok: true, x: 1 });
    assert.deepEqual(seen.at(-1).b, { a: 1 });

    pi.handlers.tool_execution_start({ toolName: "read" });
    await new Promise((r) => setTimeout(r, 50));
    const ev = seen.find((s) => s.u === "/v1/events");
    assert.equal(ev.b.type, "tool_start");

    assert.equal((await pi.handlers.tool_call({ toolName: "bash" })).block, true);
    assert.equal((await pi.handlers.tool_call({ toolName: "t3_thread_send" })).block, true);
    // pi names MCP tools mcp__<server>__<tool>: an agent archived its own thread through this
    assert.equal((await pi.handlers.tool_call({ toolName: "mcp__t3-code__t3_thread_organize" })).block, true);
    assert.equal((await pi.handlers.tool_call({ toolName: "mcp__t3-code__pull_request_merge" })).block, true);
    assert.equal(await pi.handlers.tool_call({ toolName: "mcp__t3-code__t3_thread_read" }), undefined);
    assert.equal(await pi.handlers.tool_call({ toolName: "mcp__t3-code__delegate_task" }), undefined);
    assert.equal(await pi.handlers.tool_call({ toolName: "read" }), undefined);
  } finally {
    server.close();
  }
});
