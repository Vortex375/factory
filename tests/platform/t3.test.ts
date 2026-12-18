// Opt-in: FACTORY_PLATFORM_TESTS=1 FACTORY_TEST_MODEL=<cheap model>. Needs live T3 + pi + the factory-pi provider instance (quickstart §0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { deleteBinding, startApi, writeBinding } from "../../src/core/api.ts";
import { DEFAULTS } from "../../src/core/config.ts";
import { T3Host, readToken } from "../../src/core/host.ts";
import { addWorktree } from "../../src/core/git.ts";
import { commitFiles, createTempRepo } from "../helpers/git.ts";

const model = process.env.FACTORY_TEST_MODEL;
const on = process.env.FACTORY_PLATFORM_TESTS === "1";

test("T3 + pi: idle worktree launch, /v1/me, title survives a turn, terminate archives", { skip: !on || !model, timeout: 360_000 }, async () => {
  const repo = createTempRepo();
  commitFiles(repo, { "a.txt": "a\n" }, "base");
  const wt = join(repo, ".factory-wt");
  addWorktree(repo, wt, "platform-test", "main");

  const seen = { me: [] as string[], tools: [] as { thread: string; name: string }[] };
  const dir = mkdtempSync(join(tmpdir(), "factory-plat-"));
  const sock = join(dir, "core.sock");
  const api = await startApi({
    socketPath: sock,
    handlers: {
      me(id) {
        seen.me.push(id);
        return { role: "implementor", packageId: "WP01", attempt: 1, title: "WP01 - Implementor", systemPrompt: "You are a test agent. When asked, call the package_status tool once and then reply done.", tools: ["package_status"] };
      },
      event: () => true,
      tool(id, name) {
        seen.tools.push({ thread: id, name });
        return { ok: true, package: "WP01", phase: "implementing" };
      },
    },
  });

  const t3 = DEFAULTS.t3;
  const tokenFile = t3.tokenFile.replace(/^~/, homedir());
  const host = new T3Host({ endpoint: t3.endpoint, token: readToken(tokenFile), providerInstance: process.env.FACTORY_PROVIDER_INSTANCE ?? t3.providerInstance, repoRoot: repo });
  const title = "WP01 - Implementor";
  let threadId = "";
  try {
    const projectId = await host.ensureProject(repo);
    const groupId = await host.ensureGroup("Factory · platform-test");
    ({ threadId } = await host.launch({ projectId, groupId, title, model: model!, worktreePath: wt })); // idle: no message yet (R3)
    writeBinding(threadId, { socket: sock, runId: "platform-test" });
    await host.send(threadId, "Call the package_status tool once, then say done.");

    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline && !(seen.tools.length && !(await host.status(threadId)).running)) await new Promise((r) => setTimeout(r, 3000));

    assert.ok(seen.me.includes(threadId), "extension resolved /v1/me with T3CODE_THREAD_ID (R2)");
    assert.ok(seen.tools.some((t) => t.thread === threadId && t.name === "package_status"), "package_status reached the core with the thread id");
    assert.equal((await host.status(threadId)).title, title, "title unchanged after a completed turn (R6)");

    await host.terminate(threadId);
    assert.equal((await host.status(threadId)).alive, false, "terminate archives the thread");
    const tr = await host.transcript(threadId, "messages");
    assert.ok(tr.entries.length > 0, "transcript still readable after archive");
  } finally {
    if (threadId) deleteBinding(threadId);
    await api.close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
  }
});
