import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteBinding, startApi, writeBinding } from "../../src/core/api.ts";

function call(socketPath: string, method: string, path: string, thread?: string, body?: unknown) {
  return new Promise<{ status: number; json?: any }>((ok, bad) => {
    const req = request({ socketPath, method, path, headers: thread ? { "x-factory-thread": thread } : {} }, (res) => {
      let s = "";
      res.on("data", (c) => (s += c));
      res.on("end", () => ok({ status: res.statusCode!, json: s ? JSON.parse(s) : undefined }));
    });
    req.on("error", bad);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

test("api: routes, 403, tool 200 with ok:false, stale socket, bindings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "api-"));
  const sock = join(dir, "core.sock");
  writeFileSync(sock, "stale");
  const events: unknown[] = [];
  const api = await startApi({ socketPath: sock, handlers: {
    me: (t) => (t === "t1" ? { role: "implementor" } : undefined),
    event: (t, ev) => { if (t !== "t1") return false; events.push(ev); return true; },
    tool: (t, name, p) => (t === "t1" ? { ok: false, error: "nope", name, p } : undefined),
  } });
  try {
    assert.equal((await call(sock, "GET", "/v1/me")).status, 403);
    assert.equal((await call(sock, "GET", "/v1/me", "zz")).status, 403);
    assert.deepEqual((await call(sock, "GET", "/v1/me", "t1")).json, { role: "implementor" });
    const t = await call(sock, "POST", "/v1/tools/handoff_to_review", "t1", { summary: "s" });
    assert.equal(t.status, 200);
    assert.deepEqual(t.json, { ok: false, error: "nope", name: "handoff_to_review", p: { summary: "s" } });
    assert.equal((await call(sock, "POST", "/v1/tools/x", "zz", {})).status, 403);
    assert.equal((await call(sock, "POST", "/v1/events", "t1", { type: "agent_start", at: "now" })).status, 204);
    assert.deepEqual(events, [{ type: "agent_start", at: "now" }]);
    assert.equal((await call(sock, "POST", "/v1/events", "zz", { type: "x", at: "n" })).status, 403);
    assert.equal((await call(sock, "GET", "/v1/nope", "t1")).status, 404);
  } finally {
    await api.close();
  }
  assert.ok(!existsSync(sock));

  writeBinding("t1", { socket: sock, runId: "r" }, dir);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "t1.json"), "utf8")), { socket: sock, runId: "r" });
  deleteBinding("t1", dir);
  assert.ok(!existsSync(join(dir, "t1.json")));
});
