// Transport-only core API (contracts/core-api.md): HTTP/1.1 JSON over a Unix socket. Logic is injected.
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeJsonAtomic } from "./store.ts";

export type ApiHandlers = {
  /** Return undefined for an unknown or terminated thread (-> 403). */
  me(threadId: string): unknown | undefined | Promise<unknown | undefined>;
  event(threadId: string, ev: { type: string; at: string; detail?: unknown }): boolean | Promise<boolean>;
  tool(threadId: string, name: string, params: unknown): unknown | undefined | Promise<unknown | undefined>;
};

const send = (res: ServerResponse, status: number, body?: unknown) => {
  if (body === undefined) return res.writeHead(status).end();
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
};

async function readJson(req: IncomingMessage): Promise<unknown> {
  let s = "";
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}

async function route(req: IncomingMessage, res: ServerResponse, h: ApiHandlers) {
  const thread = req.headers["x-factory-thread"];
  if (typeof thread !== "string" || !thread) return send(res, 403, { error: "missing X-Factory-Thread" });
  const url = new URL(req.url ?? "/", "http://x");
  const tool = /^\/v1\/tools\/([\w.-]+)$/.exec(url.pathname);
  if (req.method === "GET" && url.pathname === "/v1/me") {
    const me = await h.me(thread);
    return me === undefined ? send(res, 403, { error: "unknown thread" }) : send(res, 200, me);
  }
  if (req.method === "POST" && (url.pathname === "/v1/events" || tool)) {
    let body: unknown;
    try { body = await readJson(req); } catch { return send(res, 400, { error: "invalid JSON" }); }
    if (tool) {
      const r = await h.tool(thread, tool[1], body);
      return r === undefined ? send(res, 403, { error: "unknown thread" }) : send(res, 200, r); // {ok:false} is still 200
    }
    return (await h.event(thread, body as { type: string; at: string })) ? send(res, 204) : send(res, 403, { error: "unknown thread" });
  }
  send(res, 404, { error: "not found" });
}

export async function startApi(opts: { socketPath: string; handlers: ApiHandlers }): Promise<{ close(): Promise<void> }> {
  rmSync(opts.socketPath, { force: true }); // stale socket from a crashed run
  const server = createServer((req, res) => {
    route(req, res, opts.handlers).catch((e) => send(res, 500, { error: String(e?.message ?? e) }));
  });
  await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(opts.socketPath, ok); });
  return {
    close: () => new Promise<void>((ok) => { server.close(() => { rmSync(opts.socketPath, { force: true }); ok(); }); server.closeAllConnections(); }),
  };
}

// --- binding records: $XDG_STATE_HOME/factory/threads/<threadId>.json (research R2) ---

export const bindingsDir = (): string => join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "factory", "threads");

export function writeBinding(threadId: string, b: { socket: string; runId: string }, dir = bindingsDir()): void {
  mkdirSync(dir, { recursive: true });
  writeJsonAtomic(join(dir, `${threadId}.json`), b);
}

export function deleteBinding(threadId: string, dir = bindingsDir()): void {
  rmSync(join(dir, `${threadId}.json`), { force: true });
}
