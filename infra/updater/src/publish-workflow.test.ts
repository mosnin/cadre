import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const workflowText = readFileSync(
  path.resolve(import.meta.dirname, "../../../.github/workflows/publish-server-image.yml"),
  "utf8",
);
interface WorkflowJob {
  if?: string;
  needs?: string;
  "runs-on"?: string;
  strategy?: { matrix?: { arch?: string[]; include?: Array<Record<string, string>> } };
}

const workflow = parse(workflowText) as {
  jobs: {
    validate: WorkflowJob;
    build: WorkflowJob;
    publish: WorkflowJob;
    downloads: WorkflowJob & { permissions?: Record<string, string>; env?: Record<string, string> };
  };
};

describe("server image publish workflow", () => {
  it("builds every architecture natively instead of emulating arm64", () => {
    expect(workflowText).not.toContain("setup-qemu-action");
    const build = workflow.jobs.build;
    expect(build["runs-on"]).toContain("matrix.runner");
    expect(build.strategy?.matrix?.arch).toEqual(["amd64", "arm64"]);
    const runners = Object.fromEntries(
      (build.strategy?.matrix?.include ?? [])
        .filter((entry) => entry.arch !== undefined)
        .map((entry) => [entry.arch, entry.runner]),
    );
    expect(runners).toEqual({ amd64: "ubuntu-latest", arm64: "ubuntu-24.04-arm" });
  });

  it("publishes one verified multi-arch manifest per image after both builds", () => {
    const publish = workflow.jobs.publish;
    expect(publish.needs).toBe("build");
    expect(workflowText).toContain("push-by-digest=true");
    expect(workflowText).toContain("docker buildx imagetools create");
    expect(workflowText).toContain("for want in linux/amd64 linux/arm64");
    expect(workflowText).toContain("actions/attest-build-provenance@");
  });

  it("keeps pull requests read-only and every action pinned to a commit", () => {
    const validate = workflow.jobs.validate;
    const build = workflow.jobs.build;
    const publish = workflow.jobs.publish;
    expect(validate.if).toBe("github.event_name == 'pull_request'");
    expect(build.if).toBe("github.event_name != 'pull_request'");
    expect(publish.if).toBe("github.event_name != 'pull_request'");
    expect(workflowText).toContain("push: false");
    for (const match of workflowText.matchAll(/uses:\s+([^\s#]+)/g)) {
      expect(match[1], match[1]).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it("publishes the installer and release list to the download host, not the repository", () => {
    const downloads = workflow.jobs.downloads;
    expect(downloads.needs).toBe("publish");
    expect(downloads.if).toBe("github.event_name == 'push'");
    expect(downloads.permissions).toEqual({ contents: "read" });
    for (const secret of [
      "CADRE_DOWNLOADS_URL",
      "R2_ACCOUNT_ID",
      "R2_BUCKET",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
    ]) {
      expect(downloads.env?.[secret]).toBe(`\${{ secrets.${secret} }}`);
    }
    expect(workflowText).toContain(
      "format('CADRE_DOWNLOADS_URL={0}', secrets.CADRE_DOWNLOADS_URL)",
    );
    expect(workflowText).toContain(
      'scripts/publish-downloads.sh "$entry" install SHA256SUMS install-images.sh',
    );
    expect(workflowText).toContain('scripts/publish-downloads.sh "$list" server releases.txt');
    expect(workflowText).toContain("https://downloads.cadre.example/install/current");
    expect(workflowText).not.toMatch(/raw\.githubusercontent|r2\.cloudflarestorage\.com/);
  });
});
