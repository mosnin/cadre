/**
 * What Cadre may do on a pull request it watches.
 *
 * Watching a PR means reading it, then helping it land: answering review comments, pushing
 * fixes to its own branch, re-running flaky checks. The person who opened the PR still owns
 * it. So the policy has three tiers, and nothing a watcher is told by the PR (a comment, a
 * review, a commit message, a check log) can move an action to a lower one:
 *
 * - `allowed`: reads. They change nothing anyone else can see.
 * - `approval`: writes a person can see or undo. A person approves each one; a standing
 *   always-allow rule does not apply, because the text that prompted the write came from
 *   whoever can comment on the PR.
 * - `never`: writes that decide the PR's fate, rewrite history, or change what protects the
 *   repository. A watcher refuses these even when asked; a person does them directly.
 */

export type PrWatchTier = "allowed" | "approval" | "never";

export const PR_WATCH_ACTIONS = {
  // Reads.
  read_pr: "allowed",
  read_diff: "allowed",
  read_files: "allowed",
  read_commits: "allowed",
  read_checks: "allowed",
  read_check_logs: "allowed",
  read_reviews: "allowed",
  read_comments: "allowed",
  // Visible, reversible writes.
  comment: "approval",
  reply_to_review: "approval",
  resolve_review_thread: "approval",
  react: "approval",
  push_commit: "approval",
  rerun_checks: "approval",
  request_reviewers: "approval",
  edit_title_or_description: "approval",
  edit_labels: "approval",
  convert_to_draft: "approval",
  // The PR's fate, history, and the repository's protections.
  merge: "never",
  enable_auto_merge: "never",
  mark_ready_for_review: "never",
  close: "never",
  reopen: "never",
  approve: "never",
  dismiss_review: "never",
  force_push: "never",
  push_to_other_branch: "never",
  delete_branch: "never",
  change_base_branch: "never",
  edit_workflows: "never",
  edit_branch_protection: "never",
  edit_repository_settings: "never",
  edit_secrets: "never",
} as const satisfies Record<string, PrWatchTier>;

export type PrWatchAction = keyof typeof PR_WATCH_ACTIONS;

export type PrWatchDecision = {
  tier: PrWatchTier;
  /** The action the request was judged as. Unknown requests are judged as `unknown`. */
  action: PrWatchAction | "unknown";
  reason: string;
};

/** A request to act on the watched PR. Only `action` is required; the rest narrows it. */
export type PrWatchRequest = {
  action: PrWatchAction | (string & {});
  /** Branch a push or ref change targets. A push that does not name one is refused. */
  targetBranch?: string;
  /** Paths a push changes. */
  changedPaths?: readonly string[];
};

/** The PR being watched. */
export type WatchedPullRequest = {
  headBranch: string;
  baseBranch: string;
  defaultBranch: string;
};

/** Files that decide what CI runs and with which secrets. Changing them is `edit_workflows`. */
const PROTECTED_PATH_PATTERNS = [
  /^\.github\/workflows\//,
  /^\.github\/actions\//,
  /^\.github\/CODEOWNERS$/,
  /^CODEOWNERS$/,
  /^docs\/CODEOWNERS$/,
  /^\.gitlab-ci\.yml$/,
  /^\.circleci\//,
];

export function isProtectedPrPath(filePath: string): boolean {
  const normalized = filePath.replace(/^\.?\/+/, "");
  return PROTECTED_PATH_PATTERNS.some((pattern) => pattern.test(normalized));
}

function isKnownAction(action: string): action is PrWatchAction {
  return Object.hasOwn(PR_WATCH_ACTIONS, action);
}

function decision(action: PrWatchAction, reason: string): PrWatchDecision {
  return { tier: PR_WATCH_ACTIONS[action], action, reason };
}

/**
 * Judges one request. A push is judged by where it lands and what it touches, so a
 * `push_commit` aimed at the base branch or at a workflow file is refused, not approved.
 * Anything the policy does not name needs approval: a new verb is never silently allowed.
 */
export function decidePrWatchAction(
  request: PrWatchRequest,
  pr: WatchedPullRequest,
): PrWatchDecision {
  if (!isKnownAction(request.action)) {
    return { tier: "approval", action: "unknown", reason: "Not covered by the watch policy" };
  }
  if (request.action === "push_commit") {
    const target = request.targetBranch;
    if (target !== pr.headBranch || target === pr.baseBranch || target === pr.defaultBranch) {
      return decision("push_to_other_branch", "Pushes go only to the pull request's branch");
    }
    if (request.changedPaths?.some(isProtectedPrPath)) {
      return decision("edit_workflows", "CI and ownership files change only by hand");
    }
    return decision("push_commit", "A person approves each push");
  }
  switch (PR_WATCH_ACTIONS[request.action]) {
    case "allowed":
      return decision(request.action, "Reading changes nothing");
    case "approval":
      return decision(request.action, "A person approves each change");
    case "never":
      return decision(request.action, "A person does this directly");
  }
}

/**
 * GitHub connector tools, by the action they perform on a pull request. Tool names are
 * matched case-insensitively. A tool not listed here is judged `unknown` (approval).
 */
const GITHUB_TOOL_ACTIONS: Record<string, PrWatchAction> = {
  github_get_a_pull_request: "read_pr",
  github_list_pull_requests: "read_pr",
  github_list_pull_requests_files: "read_files",
  github_list_commits_on_a_pull_request: "read_commits",
  github_get_a_commit: "read_commits",
  github_list_check_runs_for_a_git_reference: "read_checks",
  github_get_a_check_run: "read_checks",
  github_list_workflow_runs_for_a_repository: "read_checks",
  github_download_job_logs_for_a_workflow_run: "read_check_logs",
  github_list_reviews_for_a_pull_request: "read_reviews",
  github_list_review_comments_on_a_pull_request: "read_comments",
  github_list_issue_comments: "read_comments",
  github_create_an_issue_comment: "comment",
  github_create_a_review_comment_for_a_pull_request: "reply_to_review",
  github_create_a_reply_for_a_review_comment: "reply_to_review",
  github_create_reaction_for_an_issue_comment: "react",
  github_create_or_update_file_contents: "push_commit",
  github_re_run_a_workflow: "rerun_checks",
  github_re_run_failed_jobs_from_a_workflow_run: "rerun_checks",
  github_request_reviewers_for_a_pull_request: "request_reviewers",
  github_add_labels_to_an_issue: "edit_labels",
  github_remove_a_label_from_an_issue: "edit_labels",
  github_merge_a_pull_request: "merge",
  github_enable_auto_merge: "enable_auto_merge",
  github_dismiss_a_review_for_a_pull_request: "dismiss_review",
  github_delete_a_reference: "delete_branch",
  github_update_a_reference: "force_push",
  github_update_branch_protection: "edit_branch_protection",
  github_delete_branch_protection: "edit_branch_protection",
  github_update_a_repository: "edit_repository_settings",
  github_create_or_update_a_repository_secret: "edit_secrets",
  github_delete_a_repository_secret: "edit_secrets",
};

/**
 * Maps a GitHub connector call to a watch request. Calls whose effect depends on their
 * arguments (a review that approves, an update that closes or retargets) are read from them.
 */
export function prWatchRequestFromGithubTool(
  toolName: string,
  args: Record<string, unknown> = {},
): PrWatchRequest {
  const name = toolName.toLowerCase();
  if (name === "github_create_a_review_for_a_pull_request") {
    const event = String(args.event ?? "").toUpperCase();
    return { action: event === "APPROVE" ? "approve" : "reply_to_review" };
  }
  if (name === "github_update_a_pull_request") {
    if (args.state === "closed") return { action: "close" };
    if (args.state === "open") return { action: "reopen" };
    if (typeof args.base === "string") return { action: "change_base_branch" };
    return { action: "edit_title_or_description" };
  }
  const action = GITHUB_TOOL_ACTIONS[name];
  if (!action) return { action: name };
  if (action === "push_commit" || action === "force_push" || action === "delete_branch") {
    const ref = typeof args.ref === "string" ? args.ref : undefined;
    const branch =
      typeof args.branch === "string" ? args.branch : ref?.replace(/^(refs\/)?heads\//, "");
    const changedPaths = typeof args.path === "string" ? [args.path] : undefined;
    if (action === "force_push" && args.force !== true) {
      return { action: "push_commit", targetBranch: branch, changedPaths };
    }
    return { action, targetBranch: branch, changedPaths };
  }
  return { action };
}

const GH_PR_SUBCOMMAND_ACTIONS: Record<string, PrWatchAction> = {
  view: "read_pr",
  diff: "read_diff",
  checks: "read_checks",
  list: "read_pr",
  status: "read_pr",
  comment: "comment",
  edit: "edit_title_or_description",
  merge: "merge",
  reopen: "reopen",
  ready: "mark_ready_for_review",
};

/**
 * Maps a shell command that a watching agent runs to a watch request. Only `git push` and
 * `gh pr`/`gh run` are understood; every other `gh` or `git push` form needs approval, and
 * commands that are neither are not PR actions at all (`null`).
 */
export function prWatchRequestFromCommand(command: string): PrWatchRequest | null {
  const words = command.trim().split(/\s+/).filter(Boolean);
  const [tool, sub, verb] = words;
  if (tool === "gh") {
    if (sub === "pr" && verb) {
      if (verb === "close") return { action: "close" };
      if (verb === "review") {
        if (words.includes("--approve") || words.includes("-a")) return { action: "approve" };
        return { action: "reply_to_review" };
      }
      if (verb === "merge") {
        return { action: words.includes("--auto") ? "enable_auto_merge" : "merge" };
      }
      if (verb === "edit" && words.some((word) => word === "--base" || word === "-B")) {
        return { action: "change_base_branch" };
      }
      return { action: GH_PR_SUBCOMMAND_ACTIONS[verb] ?? `gh pr ${verb}` };
    }
    if (sub === "run" && verb === "view") return { action: "read_check_logs" };
    if (sub === "run" && verb === "rerun") return { action: "rerun_checks" };
    return { action: `gh ${sub ?? ""}`.trim() };
  }
  if (tool === "git" && sub === "push") {
    const args = words.slice(2);
    const force = args.some(
      (word) =>
        word === "-f" ||
        word === "--force" ||
        word.startsWith("--force-with-lease") ||
        word.startsWith("--force-if-includes") ||
        word.startsWith("+"),
    );
    if (args.some((word) => word === "-d" || word === "--delete" || word.startsWith(":"))) {
      return { action: "delete_branch" };
    }
    if (force) return { action: "force_push" };
    if (args.some((word) => word === "--all" || word === "--mirror" || word === "--tags")) {
      return { action: "push_to_other_branch" };
    }
    const positional = args.filter((word) => !word.startsWith("-"));
    const refspec = positional[1];
    const target = refspec?.includes(":") ? refspec.split(":")[1] : refspec;
    // A bare `git push` or `HEAD` lands wherever the checkout is; a person checks that.
    if (!target || target === "HEAD") return { action: "git push" };
    return { action: "push_commit", targetBranch: target.replace(/^refs\/heads\//, "") };
  }
  return null;
}
