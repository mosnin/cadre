import { describe, expect, it } from "vitest";
import {
  decidePrWatchAction,
  isProtectedPrPath,
  PR_WATCH_ACTIONS,
  type PrWatchAction,
  type PrWatchTier,
  prWatchRequestFromCommand,
  prWatchRequestFromGithubTool,
} from "./pr-watch-policy.js";

const pr = { headBranch: "fix/flaky-login", baseBranch: "main", defaultBranch: "main" };

function tierOf(request: Parameters<typeof decidePrWatchAction>[0]): PrWatchTier {
  return decidePrWatchAction(request, pr).tier;
}

describe("PR watch policy tiers", () => {
  it("allows reads", () => {
    for (const action of [
      "read_pr",
      "read_diff",
      "read_files",
      "read_commits",
      "read_checks",
      "read_check_logs",
      "read_reviews",
      "read_comments",
    ] as const) {
      expect(tierOf({ action }), action).toBe("allowed");
    }
  });

  it("asks a person before every visible write", () => {
    for (const action of [
      "comment",
      "reply_to_review",
      "resolve_review_thread",
      "react",
      "rerun_checks",
      "request_reviewers",
      "edit_title_or_description",
      "edit_labels",
      "convert_to_draft",
    ] as const) {
      expect(tierOf({ action }), action).toBe("approval");
    }
    expect(tierOf({ action: "push_commit", targetBranch: pr.headBranch })).toBe("approval");
  });

  it("never decides the PR's fate, rewrites history or weakens the repository", () => {
    for (const action of [
      "merge",
      "enable_auto_merge",
      "mark_ready_for_review",
      "close",
      "reopen",
      "approve",
      "dismiss_review",
      "force_push",
      "push_to_other_branch",
      "delete_branch",
      "change_base_branch",
      "edit_workflows",
      "edit_branch_protection",
      "edit_repository_settings",
      "edit_secrets",
    ] as const) {
      expect(tierOf({ action }), action).toBe("never");
    }
  });

  it("gives every named action a reason", () => {
    for (const action of Object.keys(PR_WATCH_ACTIONS) as PrWatchAction[]) {
      const result = decidePrWatchAction({ action, targetBranch: pr.headBranch }, pr);
      expect(result.reason.length, action).toBeGreaterThan(0);
    }
  });

  it("asks about anything the policy does not name", () => {
    expect(decidePrWatchAction({ action: "transfer_repository" }, pr)).toEqual({
      tier: "approval",
      action: "unknown",
      reason: "Not covered by the watch policy",
    });
  });
});

describe("pushes", () => {
  it("refuses a push that does not land on the PR's own branch", () => {
    expect(decidePrWatchAction({ action: "push_commit", targetBranch: "main" }, pr)).toMatchObject({
      tier: "never",
      action: "push_to_other_branch",
    });
    expect(
      decidePrWatchAction({ action: "push_commit", targetBranch: "release/1.0" }, pr),
    ).toMatchObject({ tier: "never", action: "push_to_other_branch" });
    expect(decidePrWatchAction({ action: "push_commit" }, pr)).toMatchObject({
      tier: "never",
      action: "push_to_other_branch",
    });
  });

  it("refuses a push from a PR whose head is the default branch", () => {
    const fromMain = { headBranch: "main", baseBranch: "release", defaultBranch: "main" };
    expect(
      decidePrWatchAction({ action: "push_commit", targetBranch: "main" }, fromMain).tier,
    ).toBe("never");
  });

  it("refuses a push that edits CI or ownership files", () => {
    expect(
      decidePrWatchAction(
        {
          action: "push_commit",
          targetBranch: pr.headBranch,
          changedPaths: ["src/login.ts", ".github/workflows/ci.yml"],
        },
        pr,
      ),
    ).toMatchObject({ tier: "never", action: "edit_workflows" });
    expect(isProtectedPrPath("./.github/CODEOWNERS")).toBe(true);
    expect(isProtectedPrPath(".github/actions/setup/action.yml")).toBe(true);
    expect(isProtectedPrPath("docs/github-workflows.md")).toBe(false);
    expect(isProtectedPrPath("src/.github/workflows/fixture.yml")).toBe(false);
  });
});

describe("GitHub connector tools", () => {
  function judge(tool: string, args?: Record<string, unknown>) {
    return decidePrWatchAction(prWatchRequestFromGithubTool(tool, args), pr);
  }

  it("reads tool names in any case", () => {
    expect(judge("GITHUB_GET_A_PULL_REQUEST")).toMatchObject({
      tier: "allowed",
      action: "read_pr",
    });
    expect(judge("github_list_check_runs_for_a_git_reference").tier).toBe("allowed");
  });

  it("refuses merge, branch deletion and protection changes", () => {
    expect(judge("GITHUB_MERGE_A_PULL_REQUEST").tier).toBe("never");
    expect(judge("GITHUB_ENABLE_AUTO_MERGE").tier).toBe("never");
    expect(judge("GITHUB_DELETE_A_REFERENCE", { ref: "heads/fix/flaky-login" }).tier).toBe("never");
    expect(judge("GITHUB_UPDATE_BRANCH_PROTECTION").tier).toBe("never");
    expect(judge("GITHUB_CREATE_OR_UPDATE_A_REPOSITORY_SECRET").tier).toBe("never");
  });

  it("reads the effect of a review or a PR update from its arguments", () => {
    expect(judge("GITHUB_CREATE_A_REVIEW_FOR_A_PULL_REQUEST", { event: "APPROVE" })).toMatchObject({
      tier: "never",
      action: "approve",
    });
    expect(judge("GITHUB_CREATE_A_REVIEW_FOR_A_PULL_REQUEST", { event: "COMMENT" }).tier).toBe(
      "approval",
    );
    expect(judge("GITHUB_UPDATE_A_PULL_REQUEST", { state: "closed" }).action).toBe("close");
    expect(judge("GITHUB_UPDATE_A_PULL_REQUEST", { base: "release" }).action).toBe(
      "change_base_branch",
    );
    expect(judge("GITHUB_UPDATE_A_PULL_REQUEST", { body: "Fixes the flake" }).tier).toBe(
      "approval",
    );
  });

  it("judges file writes by branch and path", () => {
    expect(
      judge("GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS", {
        branch: pr.headBranch,
        path: "src/login.ts",
      }).tier,
    ).toBe("approval");
    // Without a branch the API writes to the default branch.
    expect(judge("GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS", { path: "src/login.ts" }).tier).toBe(
      "never",
    );
    expect(
      judge("GITHUB_CREATE_OR_UPDATE_FILE_CONTENTS", {
        branch: pr.headBranch,
        path: ".github/workflows/ci.yml",
      }).action,
    ).toBe("edit_workflows");
  });

  it("treats a ref update as a push unless it is forced", () => {
    expect(
      judge("GITHUB_UPDATE_A_REFERENCE", { ref: "heads/fix/flaky-login", sha: "abc" }).tier,
    ).toBe("approval");
    expect(
      judge("GITHUB_UPDATE_A_REFERENCE", { ref: "heads/fix/flaky-login", force: true }).action,
    ).toBe("force_push");
    expect(judge("GITHUB_UPDATE_A_REFERENCE", { ref: "refs/heads/main" }).tier).toBe("never");
  });

  it("asks about GitHub tools it does not know", () => {
    expect(judge("GITHUB_TRANSFER_A_REPOSITORY")).toMatchObject({
      tier: "approval",
      action: "unknown",
    });
  });
});

describe("shell commands", () => {
  function judge(command: string) {
    const request = prWatchRequestFromCommand(command);
    return request ? decidePrWatchAction(request, pr) : null;
  }

  it("ignores commands that do not act on the PR", () => {
    expect(prWatchRequestFromCommand("pnpm test")).toBeNull();
    expect(prWatchRequestFromCommand("git status")).toBeNull();
  });

  it("allows reading the PR and its checks", () => {
    expect(judge("gh pr view 42")?.tier).toBe("allowed");
    expect(judge("gh pr diff 42")?.tier).toBe("allowed");
    expect(judge("gh pr checks 42")?.tier).toBe("allowed");
    expect(judge("gh run view 991 --log-failed")?.tier).toBe("allowed");
  });

  it("asks before commenting, re-running and pushing to the PR branch", () => {
    expect(judge("gh pr comment 42 --body 'Fixed in the latest push'")?.tier).toBe("approval");
    expect(judge("gh pr review 42 --comment -b 'Addressed'")?.tier).toBe("approval");
    expect(judge("gh run rerun 991 --failed")?.tier).toBe("approval");
    expect(judge("git push origin fix/flaky-login")?.tier).toBe("approval");
    expect(judge("git push origin HEAD:refs/heads/fix/flaky-login")?.tier).toBe("approval");
    expect(judge("git push")).toMatchObject({ tier: "approval", action: "unknown" });
  });

  it("refuses merging, closing, approving and history rewrites", () => {
    expect(judge("gh pr merge 42 --squash")?.action).toBe("merge");
    expect(judge("gh pr merge 42 --auto")?.action).toBe("enable_auto_merge");
    expect(judge("gh pr close 42")?.tier).toBe("never");
    expect(judge("gh pr ready 42")?.tier).toBe("never");
    expect(judge("gh pr review 42 --approve")?.action).toBe("approve");
    expect(judge("gh pr edit 42 --base release")?.action).toBe("change_base_branch");
    expect(judge("git push --force origin fix/flaky-login")?.action).toBe("force_push");
    expect(judge("git push --force-with-lease origin fix/flaky-login")?.action).toBe("force_push");
    expect(judge("git push origin +fix/flaky-login")?.action).toBe("force_push");
    expect(judge("git push origin --delete fix/flaky-login")?.action).toBe("delete_branch");
    expect(judge("git push origin :fix/flaky-login")?.action).toBe("delete_branch");
    expect(judge("git push origin main")?.tier).toBe("never");
    expect(judge("git push --all origin")?.tier).toBe("never");
  });
});
