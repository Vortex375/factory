import { test } from "node:test";
import assert from "node:assert/strict";
import { setupSupervisor } from "../helpers/supervisor-setup.ts";

test("launch spawns the supervisor in the repo root with the brief", async () => {
  const s = await setupSupervisor();
  const t = s.host.threads.get(s.sup)!;
  assert.equal(t.title, "Supervisor");
  assert.equal(t.worktreePath, s.repo);
  const text = t.messages[0];
  for (const want of ["specs/f", "main", "3 packages in parallel", "- T001 ", "- T002 [P]", "- T003 [US1]", "plan_packages", "start_attempt"]) {
    assert.ok(text.includes(want), want);
  }
});

test("wake is coalesced until supervisor activity", async () => {
  const s = await setupSupervisor();
  const n = () => s.host.threads.get(s.sup)!.messages.length;
  const base = n();
  await s.life.wake("one");
  await s.life.wake("two");
  assert.equal(n(), base + 1);
  assert.equal(s.life.pendingWake, true);
  await s.call("status_report"); // factory tool call clears it
  assert.equal(s.life.pendingWake, false);
  await s.life.wake("three");
  assert.equal(n(), base + 2);
  s.life.onSupervisorActivity(); // agent_start event
  await s.life.applyEffects([{ type: "wakeSupervisor", reason: "merged" }]);
  assert.equal(n(), base + 3);
  await s.life.applyEffects([{ type: "wakeSupervisor", reason: "again" }]);
  assert.equal(n(), base + 3);
});
