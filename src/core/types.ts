// Entity types from specs/001-agent-software-factory/data-model.md. Times are ISO-8601 UTC strings.

export type Role = "supervisor" | "implementor" | "reviewer" | "acceptor";
export type RunStatus = "running" | "paused_host" | "stopping" | "stopped" | "finished" | "ended_parked";
export type PackageState = "planned" | "in_progress" | "failed" | "merged" | "parked";
export type AttemptMode = "fresh" | "continue";
export type AttemptPhase = "implementing" | "reviewing" | "accepting" | "merging" | "done";
export type AttemptOutcome = "active" | "merged" | "failed" | "abandoned";
export type Severity = "major" | "minor";
export type AgentState = "starting" | "working" | "idle" | "stuck" | "crashed" | "terminated";
export type MessageKind =
  | "brief" | "handoff" | "findings" | "verdict" | "conflict"
  | "guidance" | "nudge" | "status_report" | "event" | "note";
export type Delivery = "delivered" | "spawned" | "queued_host" | "rejected";
export type BoardKind =
  | "handoff" | "findings" | "verdict" | "residual" | "acceptance" | "guidance" | "decision" | "conflict" | "note";

export const ROLES: Role[] = ["supervisor", "implementor", "reviewer", "acceptor"];

export type Finding = {
  severity: Severity; // acceptance findings are always "major"
  text: string;
  location?: string; // file/line, or steps that reproduce
};

export type Config = {
  defaultModel: string;
  models?: Partial<Record<Role, string>>;
  maxParallelPackages: number; // 3
  supervisorIntervalMinutes: number; // 5
  stuckThresholdMinutes: number; // 10
  maxReviewCycles: number; // 3
  maxAcceptanceRejections: number; // 3
  maxAttempts: number; // 3
  dashboardPort: number; // 8790, bound to 127.0.0.1
  t3: {
    providerInstance: string; // "factory-pi"
    endpoint: string; // "http://127.0.0.1:3773/mcp"
    tokenFile: string; // "~/.config/factory/t3-token"
  };
  promptsDir?: string; // <repo>/.factory/prompts, else built-in prompts/
};

export type Task = {
  id: string; // "T012"
  done: boolean;
  parallel: boolean; // [P]
  story?: string; // "US1"
  phase: string; // enclosing "## Phase N: ..." heading
  text: string;
  packageId?: string;
};

export type Attempt = {
  n: number; // starts at 1
  mode: AttemptMode;
  worktreePath: string;
  branch: string;
  baseShaAtStart: string;
  guidance?: string;
  phase: AttemptPhase;
  reviewCycles: number;
  acceptanceRejections: number;
  reviewedSha?: string;
  acceptedSha?: string;
  openFindings: Finding[];
  outcome: AttemptOutcome;
  failureReason?: string;
  agents: { implementor?: string; reviewer?: string; acceptor?: string };
};

export type WorkPackage = {
  id: string; // WP01...
  title: string;
  brief: string;
  amendments: { at: string; text: string; reason: string }[];
  taskIds: string[];
  dependsOn: string[];
  groupingReason: string;
  state: PackageState;
  attempts: Attempt[];
  parkedWriteup?: string;
  startedAt?: string;
  finishedAt?: string;
};

export type Agent = {
  id: string; // T3 thread id
  role: Role;
  packageId?: string;
  attempt?: number;
  title: string;
  model: string;
  link: string;
  state: AgentState;
  lastActivityAt: string;
  lastMessageAt: string;
  startedAt: string;
  endedAt?: string;
  endReason?: string;
  replacedBy?: string;
};

export type Message = {
  id: string;
  at: string;
  from: { role: Role | "core"; agentId?: string };
  to: { role: Role; agentId?: string };
  packageId?: string;
  attempt?: number;
  kind: MessageKind;
  body: string;
  delivery: Delivery;
  rejectReason?: string;
};

export type BoardEntry = {
  at: string;
  author: Role;
  attempt?: number;
  kind: BoardKind;
  body: string; // markdown
};

export type SupervisorAction = {
  at: string;
  action: string; // tool name or core-initiated action (core.replace_supervisor, ...)
  packageId?: string;
  agentId?: string;
  reason: string;
  details?: Record<string, unknown>;
};

export type Run = {
  id: string; // feature directory name
  featureDir: string; // relative to repoRoot
  repoRoot: string; // absolute
  baseBranch: string;
  baseShaAtStart: string;
  status: RunStatus;
  config: Config;
  startedAt: string;
  endedAt?: string;
  t3: { projectId: string; groupId: string; providerInstance: string };
  supervisorAgentId?: string;
  tasks: Task[];
  packages: WorkPackage[];
  pendingDeliveries: Message[];
  agents: Agent[]; // every agent ever launched in this run, incl. terminated (history)
  reportPath?: string;
};
