import { HostUnavailable } from "../../src/core/host.ts";
import type { LaunchOpts, SessionHost, ThreadStatus, TranscriptPage, TranscriptView } from "../../src/core/host.ts";

export type FakeThread = {
  title: string;
  model: string;
  worktreePath?: string;
  groupId: string;
  alive: boolean;
  running: boolean;
  interrupted?: boolean;
  archived: boolean;
  error?: string;
  messages: string[];
};

export class FakeHost implements SessionHost {
  calls: { method: string; args: unknown[] }[] = [];
  threads = new Map<string, FakeThread>();
  unavailable = false;
  launchDelayMs = 0; // > 0 makes launches take real time, so parallel launches overlap like on T3
  onTerminate?: (threadId: string) => Promise<void> | void; // runs while T3 is still stopping the thread
  private n = 0;

  private rec(method: string, ...args: unknown[]) {
    this.calls.push({ method, args });
    if (this.unavailable) throw new HostUnavailable();
  }
  private get(id: string): FakeThread {
    const t = this.threads.get(id);
    if (!t) throw new Error(`unknown thread ${id}`);
    return t;
  }

  async ensureProject(repoRoot: string) {
    this.rec("ensureProject", repoRoot);
    return `p:${repoRoot}`;
  }
  async ensureGroup(name: string) {
    this.rec("ensureGroup", name);
    return `g:${name}`;
  }
  async launch(o: LaunchOpts) {
    this.rec("launch", o);
    if (this.launchDelayMs) await new Promise((r) => setTimeout(r, this.launchDelayMs));
    const threadId = `t${++this.n}`;
    this.threads.set(threadId, { title: o.title, model: o.model, worktreePath: o.worktreePath, groupId: o.groupId, alive: true, running: false, archived: false, messages: [] });
    return { threadId, link: `t3://thread/${threadId}` };
  }
  async send(threadId: string, text: string) {
    this.rec("send", threadId, text);
    this.get(threadId).messages.push(text);
  }
  async status(threadId: string): Promise<ThreadStatus> {
    this.rec("status", threadId);
    const { alive, running, title, error, interrupted } = this.get(threadId);
    return { alive, running, title, ...(error ? { error } : {}), ...(interrupted ? { interrupted } : {}) };
  }
  async transcript(threadId: string, view: TranscriptView, cursor?: string): Promise<TranscriptPage> {
    this.rec("transcript", threadId, view, cursor);
    return { entries: [...this.get(threadId).messages] };
  }
  async rename(threadId: string, title: string) {
    this.rec("rename", threadId, title);
    this.get(threadId).title = title;
  }
  async terminate(threadId: string) {
    this.rec("terminate", threadId);
    Object.assign(this.get(threadId), { running: false, interrupted: true }); // T3 interrupts the run first
    await this.onTerminate?.(threadId);
    Object.assign(this.get(threadId), { alive: false, running: false, archived: true });
  }

  /** Test driver: simulate crashes, title drift, etc. Not recorded in `calls`. */
  setStatus(threadId: string, partial: Partial<FakeThread>) {
    Object.assign(this.get(threadId), partial);
  }
}
