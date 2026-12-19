// JSON Schemas for factory tools (contracts/factory-tools.md), shared by core and extension.
import type { Role } from "./types.ts";

type Schema = Record<string, unknown>;
export type ToolSchema = { description: string; parameters: Schema };

const str = (description: string): Schema => ({ type: "string", description });
// Parameterless tools accept (and the core drops) stray keys: some models invent a dummy
// argument for an empty schema and then loop on the validation error.
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({
  type: "object", properties, required, additionalProperties: Object.keys(properties).length === 0,
});
const reason = str("Why you are making this call. Logged for the audit trail.");
const sup = (description: string, properties: Record<string, Schema> = {}, required: string[] = []): ToolSchema => ({
  description,
  parameters: obj({ ...properties, reason }, [...required, "reason"]),
});
const packageId = str("Work package id, e.g. WP03.");
const agentId = str("Agent (thread) id.");
const findings = (withSeverity: boolean): Schema => ({
  type: "array",
  items: obj(
    {
      ...(withSeverity ? { severity: { enum: ["major", "minor"] } } : {}),
      text: str("The finding."),
      ...(withSeverity
        ? { location: str("File/line or step that reproduces it.") }
        : { steps: str("Steps that reproduce it.") }),
    },
    withSeverity ? ["severity", "text"] : ["text"],
  ),
});

const requirements: Schema = {
  type: "array",
  description: "One entry per requirement assigned to the package (see the brief). Required when the package has requirements.",
  items: obj(
    {
      id: str("Requirement id, e.g. FR-001."),
      status: { enum: ["met", "not_met", "not_verifiable"] },
      evidence: str("Required for met: what you exercised and observed (at least 10 characters)."),
      reason: str("Required for not_met and not_verifiable."),
    },
    ["id", "status"],
  ),
};

export const TOOLS: Record<string, ToolSchema> = {
  // All package roles
  board_read: {
    description: "Read your work package's message board (markdown) plus its brief and amendments.",
    parameters: obj({}),
  },
  board_post: {
    description: "Append a note or decision to your work package's board for other agents and the Supervisor.",
    parameters: obj({ kind: { enum: ["note", "decision"] }, text: str("Markdown text.") }, ["kind", "text"]),
  },
  package_status: {
    description: "Show your package's phase, review/acceptance cycle counts, current agent per role, and open findings.",
    parameters: obj({}),
  },
  request_decision: {
    description:
      "Ask the Supervisor to decide a product or spec question you must not decide alone (e.g. a requirement that cannot be met, a task that cannot be completed). Returns {requestId}; the decision arrives as a message. The same open question is not recorded twice.",
    parameters: obj({
      question: str("The question, specific enough to answer."),
      context: str("What you found and why you cannot decide it."),
      options: { type: "array", description: "Options you see, if any.", items: { type: "string" } },
      packageId: str("Supervisor only: the package the question is about. Package roles always ask about their own package."),
      reason: str("Supervisor only: logged for the audit trail."),
      requirementIds: { type: "array", description: "Requirement ids the question concerns.", items: { type: "string" } },
      taskIds: { type: "array", description: "Task ids the question concerns.", items: { type: "string" } },
    }, ["question", "context"]),
  },
  // Implementor
  handoff_to_review: {
    description:
      "Hand your work to the Reviewer. Only valid in phase 'implementing' and only when the worktree is clean (commit everything first). Summarise what changed and how you tested it.",
    parameters: obj({
      summary: str("What changed and how it was tested."),
      releaseNotes: str("Optional: what must be released or deployed together with this change (migrations, flags, configuration, ordering)."),
    }, ["summary"]),
  },
  // Reviewer
  review_verdict: {
    description:
      "Submit your review verdict. Only valid in phase 'reviewing'. 'approve' (no findings) sends the work to the Acceptor; 'changes' sends findings, minor ones too, back to the Implementor and requires at least one finding. An 'approve' with findings is handled as 'changes'. At the last review cycle the core approves if only minor findings remain and fails the attempt if a major one remains.",
    parameters: {
      ...obj(
        {
          verdict: { enum: ["approve", "changes"] },
          summary: str("Review summary."),
          findings: findings(true),
          requirements,
          unplannedFiles: {
            type: "array",
            description: "Changed files no task names (listed in the handoff), each with why it belongs. An approve needs every one justified here or named in a finding.",
            items: obj({ path: str("The file."), justification: str("Why this change belongs in the package.") }, ["path", "justification"]),
          },
        },
        ["verdict", "summary"],
      ),
      description: "findings is required (non-empty) when verdict is 'changes'.",
    },
  },
  // Acceptor
  acceptance_verdict: {
    description:
      "Reject the work after acceptance testing. Only valid in phase 'accepting'. Sends findings back to the Implementor (or fails the attempt at the rejection limit). To approve, call complete_package instead.",
    parameters: obj(
      { verdict: { enum: ["reject"] }, summary: str("Why it was rejected."), findings: findings(false) },
      ["verdict", "summary", "findings"],
    ),
  },
  sync_with_base: {
    description:
      "Merge the latest base branch into the attempt branch. Only valid in phase 'accepting'. Returns {upToDate}, {merged: sha} or {conflicts: paths}; on conflicts the merge is aborted and the work returns to the Implementor.",
    parameters: obj({}),
  },
  complete_package: {
    description:
      "Accept the work and merge it into the base branch. Only valid in phase 'accepting', after sync_with_base, with all checks done. Provide evidence of what you actually exercised. Returns {mergeSha} or the failed merge precondition.",
    parameters: obj(
      {
        summary: str("Acceptance summary."),
        evidence: str("What was exercised: commands, browser/emulator steps, observed results."),
        uiTesting: { enum: ["performed", "not_applicable"] },
        notApplicableReason: str("Required when uiTesting is not_applicable."),
        requirements,
        tasks: {
          type: "array",
          description: "One entry per task of the package: done, or not done with a reason. A not-done task needs a Supervisor decision that allows it to stay open (request_decision).",
          items: obj({ id: str("Task id."), done: { type: "boolean" }, reason: str("Required when done is false.") }, ["id", "done"]),
        },
      },
      ["summary", "evidence", "uiTesting", "tasks"],
    ),
  },
  // Feature reviewer
  feature_review_read: {
    description: "Read the brief of your feature review round again: spec and contracts, requirement statuses, packages, merge commits, earlier rounds and how their findings were resolved.",
    parameters: obj({}),
  },
  feature_review_verdict: {
    description:
      "Submit the verdict of your feature review round, once. Report every finding, minor ones too, each with locations (path or path:line). An empty findings list means the feature passed. Optionally list release notes (what must be released or deployed together). Your session ends after this call.",
    parameters: obj({
      summary: str("Review summary."),
      findings: {
        type: "array",
        description: "May be empty.",
        items: obj({
          severity: { enum: ["major", "minor"] },
          text: str("The finding."),
          locations: { type: "array", items: { type: "string" }, description: "Files, as path or path:line. A finding may span several packages." },
        }, ["severity", "text", "locations"]),
      },
      releaseNotes: { type: "array", items: { type: "string" }, description: "Things to release or deploy together, or in a given order." },
    }, ["summary", "findings"]),
  },
  // Supervisor (all require reason)
  status_report: sup("Get the current run status report on demand (same as the periodic one)."),
  list_agents: sup("List agents and their states.", {
    includeTerminated: { type: "boolean", description: "Include terminated agents." },
  }),
  read_transcript: sup(
    "Read another agent's transcript or activity.",
    { agentId, view: { enum: ["messages", "activity"] }, cursor: str("Pagination cursor from a previous call.") },
    ["agentId", "view"],
  ),
  inspect_package: sup(
    "Inspect a package: brief, attempts, board, git log and diff --stat against base, and worktree status.",
    { packageId },
    ["packageId"],
  ),
  plan_packages: sup(
    "Submit the work package plan. Only at run start, or to re-plan packages still in state 'planned'. Every open task must appear in exactly one package; when the spec has requirements, every requirement must be in some package's requirementIds or in outOfScope with a reason; dependsOn ids must exist; the graph must be acyclic.",
    {
      packages: {
        type: "array",
        items: obj(
          {
            id: str("WP01, WP02, ... in plan order."),
            title: str("Package title."),
            brief: str("Goal, included tasks, spec references and acceptance criteria."),
            taskIds: { type: "array", items: { type: "string" } },
            dependsOn: { type: "array", items: { type: "string" } },
            groupingReason: str("Why these tasks belong together."),
            requirementIds: { type: "array", items: { type: "string" }, description: "Requirement ids (FR-001, US1-AS2, contracts/x.md) this package must satisfy. May overlap with other packages." },
            fixes: { type: "array", items: { type: "string" }, description: "After a feature review: ids (R1-F1) of its unresolved findings this package fixes. Such a package may have empty taskIds; every other package needs at least one task." },
          },
          ["id", "title", "brief", "taskIds", "dependsOn", "groupingReason"],
        ),
      },
      outOfScope: {
        type: "array",
        description: "Requirements deliberately not built in this run.",
        items: obj({ id: str("Requirement id."), reason: str("Why it is out of scope.") }, ["id", "reason"]),
      },
      verification: {
        type: "array",
        description: "Required when the spec has success criteria or scenarios that are not out of scope: exactly one entry for each. A re-plan may omit it to keep the stored entries.",
        items: obj({
          requirementId: str("A success criterion or scenario id."),
          method: { enum: ["test", "manual", "measurement"] },
          needs: { type: "array", items: { type: "string" }, description: "What verification requires (services, devices, accounts, data)." },
          gaps: { type: "array", items: { type: "string" }, description: "The needs the verification environment cannot provide; must be a subset of needs." },
        }, ["requirementId", "method", "needs", "gaps"]),
      },
    },
    ["packages"],
  ),
  start_attempt: sup(
    "Start an attempt on a ready package (planned or failed, dependencies merged, below the parallel limit and maxAttempts). Launches a new Implementor. 'continue' reuses the previous attempt's worktree and requires a previous attempt.",
    { packageId, mode: { enum: ["fresh", "continue"] }, guidance: str("Instructions for this attempt.") },
    ["packageId", "mode"],
  ),
  replace_agent: sup(
    "Terminate an agent and launch a fresh one of the same role on the same attempt, with the board, brief and your guidance.",
    { agentId, guidance: str("What the new agent should know or do differently.") },
    ["agentId", "guidance"],
  ),
  nudge_agent: sup("Queue a message to an agent, e.g. to continue.", { agentId, message: str("Message text.") }, [
    "agentId",
    "message",
  ]),
  amend_brief: sup("Add an amendment to a package's brief and post it to its board.", { packageId, text: str("Amendment.") }, [
    "packageId",
    "text",
  ]),
  fail_attempt: sup("Fail the package's current attempt and terminate its agents.", { packageId }, ["packageId"]),
  park_package: sup(
    "Park a package for human attention. Only valid in state 'failed'.",
    { packageId, writeup: str("What was tried, why it failed, what a human should look at.") },
    ["packageId", "writeup"],
  ),
  verify_package: sup(
    "Deterministically verify a package's record (handoff, review approval, acceptance with evidence, merge commit on base, tasks checked). Returns pass or the list of gaps.",
    { packageId },
    ["packageId"],
  ),
  cleanup_package: sup(
    "Terminate and archive the package's threads and remove its worktree. Deletes the branch only if merged.",
    { packageId },
    ["packageId"],
  ),
  decide: sup(
    "Decide a request from an agent (requestId), or record a product decision of your own. Always give reasoning: every decision is reported to the user. Waivers and open tasks are only possible through this tool.",
    {
      requestId: str("The open request to answer, e.g. D001. Omit for a decision on your own initiative."),
      choice: str("What is decided."),
      reasoning: str("Why."),
      waiveRequirements: { type: "array", description: "Requirement ids assigned to the package that need not be met.", items: { type: "string" } },
      allowOpenTasks: { type: "array", description: "Task ids of the package that may stay open.", items: { type: "string" } },
      packageId: str("Required without requestId when waivers or open tasks are given."),
      gapRequirementIds: { type: "array", description: "Requirement ids whose verification gaps this decision settles (verify partially, use a substitute, or mark not verifiable, with the reason).", items: { type: "string" } },
      findingIds: { type: "array", description: "Unresolved findings (R1-F1) of the last feature review that this decision resolves without a fix.", items: { type: "string" } },
    },
    ["choice", "reasoning"],
  ),
  log_decision: sup("Record a decision, e.g. why capacity was left unused.", {
    text: str("The decision."),
    packageId,
  }, ["text"]),
  finish_run: sup(
    "Finish the run. Only valid when every package is merged or no package can move, and the feature review is done with every finding resolved (or its round limit reached). Writes report.md.",
    { report: str("Final report in markdown.") },
    ["report"],
  ),
};

const PACKAGE_TOOLS = ["board_read", "board_post", "package_status", "request_decision"];

export const ROLE_TOOLS: Record<Role, string[]> = {
  supervisor: [
    "status_report", "list_agents", "read_transcript", "inspect_package", "plan_packages", "start_attempt",
    "replace_agent", "nudge_agent", "amend_brief", "fail_attempt", "park_package", "verify_package",
    "cleanup_package", "log_decision", "decide", "request_decision", "finish_run",
  ],
  implementor: [...PACKAGE_TOOLS, "handoff_to_review"],
  reviewer: [...PACKAGE_TOOLS, "review_verdict"],
  acceptor: [...PACKAGE_TOOLS, "acceptance_verdict", "sync_with_base", "complete_package"],
  featureReviewer: ["feature_review_read", "feature_review_verdict", "request_decision"],
};
