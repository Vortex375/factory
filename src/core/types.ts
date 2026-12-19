// Entity types from specs/001-agent-software-factory/data-model.md. Times are ISO-8601 UTC strings.

export type Role = "supervisor" | "implementor" | "reviewer" | "acceptor" | "featureReviewer";
export type RunStatus = "running" | "paused_host" | "stopping" | "stopped" | "finished" | "ended_parked" | "ended_incomplete";
export type PackageState = "planned" | "in_progress" | "failed" | "merged" | "parked";
export type AttemptMode = "fresh" | "continue";
export type AttemptPhase = "implementing" | "reviewing" | "accepting" | "merging" | "done";
export type AttemptOutcome = "active" | "merged" | "failed" | "abandoned";
export type Severity = "major" | "minor";
export type AgentState = "starting" | "working" | "idle" | "stuck" | "crashed" | "terminated";
export type MessageKind =
  | "brief" | "handoff" | "findings" | "verdict" | "conflict"
  | "guidance" | "nudge" | "status_report" | "event" | "note" | "decision";
export type Delivery = "delivered" | "spawned" | "queued_host" | "rejected";
export type BoardKind =
  | "handoff" | "findings" | "verdict" | "residual" | "acceptance" | "guidance" | "decision" | "conflict" | "note";

export const ROLES: Role[] = ["supervisor", "implementor", "reviewer", "acceptor", "featureReviewer"];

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
  maxFeatureReviewRounds: number; // 2, integer >= 1
  verification?: string; // free text: how to verify here (services, emulators, accounts)
  standards?: string[]; // repo-relative standards documents; replaces auto-detection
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
  openReason?: string; // set when a merged package reported the task not done
  decisionId?: string; // the decision that allowed it to stay open
};

export type Requirement = {
  id: string; // "FR-001", "SC-002", "US1-AS2" or "contracts/<file>"
  kind: "functional" | "success" | "scenario" | "contract";
  text: string;
  story?: string; // "US1" for scenarios
};

export type RequirementStatus = "met" | "not_met" | "not_verifiable";

export type LedgerEntry = {
  at: string;
  requirementId: string;
  packageId: string;
  attempt: number;
  role: "reviewer" | "acceptor";
  status: RequirementStatus;
  evidence?: string;
  reason?: string;
};

export type Decision = {
  id: string; // "D001"
  packageId?: string;
  raisedBy?: { role: Role; agentId: string };
  question: string;
  context: string;
  options: string[];
  requirementIds: string[];
  taskIds: string[];
  state: "open" | "decided";
  raisedAt: string;
  choice?: string;
  reasoning?: string;
  decidedAt?: string;
  waiveRequirements: string[];
  allowOpenTasks: string[];
  duplicateOf?: string;
  findingIds?: string[]; // feature findings resolved without a fix
  gapRequirementIds?: string[]; // requirements whose verification gaps this settles
};

export type FeatureFinding = {
  id: string; // "R<round>-F<k>"
  severity: Severity;
  text: string;
  locations: string[]; // path or path:line
  resolvedBy?: { packageId: string } | { decisionId: string };
};

export type FeatureReview = {
  round: number; // 1-based
  state: "running" | "done";
  agentId?: string;
  worktreePath: string;
  baseRange: string; // "<baseShaAtStart>..<base head at round start>"
  startedAt: string;
  endedAt?: string;
  summary?: string;
  findings: FeatureFinding[];
  releaseNotes: string[];
};

export type VerificationEntry = {
  requirementId: string;
  method: "test" | "manual" | "measurement";
  needs: string[];
  gaps: string[]; // subset of needs
  gapDecisionId?: string;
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
  releaseNotes?: string;
};

export type WorkPackage = {
  id: string; // WP01...
  title: string;
  brief: string;
  amendments: { at: string; text: string; reason: string }[];
  taskIds: string[];
  requirementIds?: string[];
  fixes?: string[]; // feature-finding ids this package fixes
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
  round?: number; // featureReviewer only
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
  requirements?: Requirement[]; // snapshot taken at run start
  outOfScope?: { id: string; reason: string }[];
  decisions?: Decision[];
  specHash?: string; // SHA-256 of spec.md at run start
  featureReviews?: FeatureReview[];
  verification?: VerificationEntry[];
};
