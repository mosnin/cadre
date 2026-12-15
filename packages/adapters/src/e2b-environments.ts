import { randomUUID } from "node:crypto";
import {
  type AdapterContext,
  type EnvironmentCreateRequest,
  type EnvironmentExecRequest,
  type EnvironmentExecResult,
  type EnvironmentFileEntry,
  type EnvironmentForkRequest,
  EnvironmentSandboxError,
  type EnvironmentSandboxProvider,
} from "@cadre/adapter-kit";
import { Sandbox } from "e2b";
import { shellQuote } from "./computer-support.js";

/**
 * Environments on E2B. A snapshot is E2B's persistent snapshot
 * (`Sandbox.createSnapshot`): its memory and filesystem as they were, kept as
 * an image that nothing runs. A fork starts `count` sandboxes from that image,
 * so every child of one snapshot starts from the same state however many
 * forks came before; nothing resumes between them. Deleting the snapshot
 * deletes the image.
 *
 * Nothing on the internet can reach an environment: sandboxes are created
 * with public traffic off, so their ports answer only through E2B's
 * authenticated proxy. `network: "none"` turns outbound traffic off after the
 * checkout, and again on every fork.
 *
 * E2B runs templates, not OCI images, so which template runs a pinned image is
 * the deployment's map, `ref@digest` to template; an image not in it is refused.
 */

const WORKSPACE = "/home/user/workspace";
const EXIT_TIMED_OUT = 124;
const MAX_LIFETIME_MS = 24 * 60 * 60_000;

export interface E2BEnvironmentBox {
  sandboxId: string;
  commands: {
    run(
      cmd: string,
      opts: {
        cwd?: string;
        envs?: Record<string, string>;
        timeoutMs?: number;
        onStdout?: (data: string) => void;
        onStderr?: (data: string) => void;
      },
    ): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  };
  files: {
    list(
      path: string,
    ): Promise<
      Array<{ name: string; path: string; type?: string; size: number; symlinkTarget?: string }>
    >;
    getInfo(path: string): Promise<{ type?: string; size: number }>;
    read(path: string, opts: { format: "bytes" }): Promise<Uint8Array>;
    write(path: string, data: ArrayBuffer): Promise<unknown>;
    remove(path: string): Promise<void>;
  };
  updateNetwork(network: { allowInternetAccess: boolean }): Promise<void>;
}

/** The slice of E2B's SDK this adapter uses; tests pass an offline fake. */
export interface E2BEnvironmentSdk {
  create(
    template: string,
    opts: {
      apiKey: string;
      timeoutMs: number;
      metadata: Record<string, string>;
      allowInternetAccess: boolean;
      network: { allowPublicTraffic: boolean };
    },
  ): Promise<E2BEnvironmentBox>;
  connect(id: string, opts: { apiKey: string; signal?: AbortSignal }): Promise<E2BEnvironmentBox>;
  createSnapshot(id: string, opts: { apiKey: string }): Promise<{ snapshotId: string }>;
  deleteSnapshot(id: string, opts: { apiKey: string; signal?: AbortSignal }): Promise<boolean>;
  kill(id: string, opts: { apiKey: string; signal?: AbortSignal }): Promise<boolean>;
}

export const e2bEnvironmentSdk: E2BEnvironmentSdk = {
  create: (template, opts) =>
    Sandbox.create(template, opts) as unknown as Promise<E2BEnvironmentBox>,
  connect: (id, opts) => Sandbox.connect(id, opts) as unknown as Promise<E2BEnvironmentBox>,
  createSnapshot: (id, opts) => Sandbox.createSnapshot(id, opts),
  deleteSnapshot: (id, opts) => Sandbox.deleteSnapshot(id, opts),
  kill: (id, opts) => Sandbox.kill(id, opts),
};

export interface E2BEnvironmentOptions {
  apiKey: string;
  /** `ref@sha256:<hex>` to the E2B template that is that image. */
  templates: Record<string, string>;
  maxChildren?: number;
  sdk?: E2BEnvironmentSdk;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

/** E2B's errors in the port's words; anything unrecognised is the provider being unavailable. */
function translate(error: unknown, what: string): EnvironmentSandboxError {
  if (error instanceof EnvironmentSandboxError) return error;
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    if (["SandboxNotFoundError", "NotFoundError", "FileNotFoundError"].includes(current.name))
      return new EnvironmentSandboxError("not_found", `${what} does not exist.`);
  }
  return new EnvironmentSandboxError(
    "unavailable",
    `E2B could not ${what.toLowerCase()}: ${errorName(error) || "error"}.`,
  );
}

export class E2BEnvironmentSandbox implements EnvironmentSandboxProvider {
  private readonly sdk: E2BEnvironmentSdk;

  constructor(private readonly options: E2BEnvironmentOptions) {
    this.sdk = options.sdk ?? e2bEnvironmentSdk;
  }

  describe() {
    return {
      id: "e2b-environments",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        snapshot: "memory" as const,
        fork: { supported: true, copyOnWrite: true, maxChildren: this.options.maxChildren ?? 20 },
        networkIsolation: true,
        outboundOnly: true,
        regions: [],
      },
    };
  }

  private get key() {
    return { apiKey: this.options.apiKey };
  }

  /**
   * Calls that only reach what exists take the caller's signal. Calls that make
   * something (create, snapshot, fork) do not: an aborted request can still
   * make it at the provider, and then nothing would know its id. The service
   * keeps such a call in flight past its deadline and records what it made.
   */
  private async box(ref: string, signal?: AbortSignal): Promise<E2BEnvironmentBox> {
    try {
      return await this.sdk.connect(ref, { ...this.key, signal });
    } catch (error) {
      throw translate(error, "The environment");
    }
  }

  private async applyNetwork(box: E2BEnvironmentBox, network: "none" | "egress") {
    await box.updateNetwork({ allowInternetAccess: network === "egress" });
  }

  async create(request: EnvironmentCreateRequest, _context: AdapterContext): Promise<string> {
    const template = this.options.templates[`${request.image.ref}@${request.image.digest}`];
    if (!template)
      throw new EnvironmentSandboxError(
        "unsupported",
        `This deployment has no E2B template for ${request.image.ref}@${request.image.digest}.`,
      );
    let box: E2BEnvironmentBox;
    try {
      box = await this.sdk.create(template, {
        ...this.key,
        timeoutMs: Math.min(request.ttlMs, MAX_LIFETIME_MS),
        metadata: { cadre: "environment" },
        // The checkout needs the network; `none` is applied once it is done.
        allowInternetAccess: true,
        network: { allowPublicTraffic: false },
      });
    } catch (error) {
      throw translate(error, "Start a sandbox");
    }
    try {
      const { url, commit } = request.repository;
      const checkout = [
        `git clone --quiet --no-checkout -- ${shellQuote(url)} ${WORKSPACE}`,
        `git -C ${WORKSPACE} checkout --quiet --detach ${shellQuote(commit)} --`,
        `test "$(git -C ${WORKSPACE} rev-parse HEAD)" = ${shellQuote(commit)}`,
      ].join(" && ");
      const done = await box.commands
        .run(checkout, { envs: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: 300_000 })
        .catch((error: unknown) => ({
          exitCode: (error as { exitCode?: number }).exitCode ?? 1,
          stdout: "",
          stderr: "",
        }));
      if (done.exitCode !== 0)
        throw new EnvironmentSandboxError(
          "invalid",
          `Could not check out ${commit} from the repository.`,
        );
      await this.applyNetwork(box, request.network);
      return box.sandboxId;
    } catch (error) {
      await this.sdk.kill(box.sandboxId, this.key).catch(() => undefined);
      throw translate(error, "Prepare the environment");
    }
  }

  async snapshot(environment: string, _context: AdapterContext) {
    try {
      const { snapshotId } = await this.sdk.createSnapshot(environment, this.key);
      return { providerRef: snapshotId, keeps: "memory" as const };
    } catch (error) {
      throw translate(error, "Snapshot the environment");
    }
  }

  async fork(
    snapshot: string,
    request: EnvironmentForkRequest,
    _context: AdapterContext,
  ): Promise<string[]> {
    // Each child starts from the snapshot's image; nothing runs the snapshot itself.
    const settled = await Promise.allSettled(
      Array.from({ length: request.count }, () =>
        this.sdk.create(snapshot, {
          ...this.key,
          timeoutMs: Math.min(request.ttlMs, MAX_LIFETIME_MS),
          metadata: { cadre: "environment" },
          allowInternetAccess: request.network === "egress",
          network: { allowPublicTraffic: false },
        }),
      ),
    );
    const children = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    try {
      const failed = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) throw translate(failed.reason, "Fork the snapshot");
      await Promise.all(children.map((child) => this.applyNetwork(child, request.network)));
      return children.map((child) => child.sandboxId);
    } catch (error) {
      // All or nothing: the children that did start are not left running.
      await Promise.all(
        children.map((child) => this.sdk.kill(child.sandboxId, this.key).catch(() => undefined)),
      );
      throw translate(error, "Fork the snapshot");
    }
  }

  async deleteSnapshot(snapshot: string, context: AdapterContext) {
    // False means it was already gone, which is what deleting asks for.
    await this.sdk
      .deleteSnapshot(snapshot, { ...this.key, signal: context.signal })
      .catch((error: unknown) => {
        const translated = translate(error, "The snapshot");
        if (translated.code !== "not_found") throw translated;
      });
  }

  async exec(
    environment: string,
    request: EnvironmentExecRequest,
    context: AdapterContext,
  ): Promise<EnvironmentExecResult> {
    const box = await this.box(environment, context.signal);
    const output: EnvironmentExecResult["output"] = [];
    let printed = 0;
    const take = (type: "stdout" | "stderr") => (data: string) => {
      if (printed >= request.maxOutputBytes) return;
      const room = request.maxOutputBytes - printed;
      const chunk =
        Buffer.byteLength(data) > room ? Buffer.from(data).subarray(0, room).toString() : data;
      printed += Buffer.byteLength(chunk);
      output.push({ type, data: chunk });
    };
    let command = request.argv.map(shellQuote).join(" ");
    let stdinPath: string | null = null;
    if (request.stdin !== undefined) {
      stdinPath = `/tmp/cadre-stdin-${randomUUID()}`;
      await box.files.write(
        stdinPath,
        new TextEncoder().encode(request.stdin).buffer as ArrayBuffer,
      );
      command = `${command} < ${stdinPath}`;
    }
    const started = Date.now();
    try {
      const result = await box.commands.run(command, {
        cwd: [WORKSPACE, request.cwd].filter(Boolean).join("/"),
        envs: request.env,
        timeoutMs: request.timeoutMs,
        onStdout: take("stdout"),
        onStderr: take("stderr"),
      });
      return { output, code: result.exitCode, timedOut: false, durationMs: Date.now() - started };
    } catch (error) {
      const exitCode = (error as { exitCode?: unknown }).exitCode;
      if (typeof exitCode === "number")
        return { output, code: exitCode, timedOut: false, durationMs: Date.now() - started };
      if (errorName(error) === "TimeoutError")
        return { output, code: EXIT_TIMED_OUT, timedOut: true, durationMs: Date.now() - started };
      throw translate(error, "Run the command");
    } finally {
      if (stdinPath) await box.files.remove(stdinPath).catch(() => undefined);
    }
  }

  async listFiles(
    environment: string,
    path: string,
    context: AdapterContext,
  ): Promise<EnvironmentFileEntry[]> {
    const box = await this.box(environment, context.signal);
    try {
      const entries = await box.files.list([WORKSPACE, path].filter(Boolean).join("/"));
      return entries.map((entry) => ({
        path: [path, entry.name].filter(Boolean).join("/"),
        kind: entry.symlinkTarget
          ? ("link" as const)
          : entry.type === "dir"
            ? ("dir" as const)
            : ("file" as const),
        size: entry.type === "dir" ? 0 : entry.size,
      }));
    } catch (error) {
      throw translate(error, path || "The workspace");
    }
  }

  async readFile(
    environment: string,
    path: string,
    context: AdapterContext,
    options: { maxBytes: number },
  ) {
    const box = await this.box(environment, context.signal);
    const full = `${WORKSPACE}/${path}`;
    try {
      const info = await box.files.getInfo(full);
      if (info.type === "dir")
        throw new EnvironmentSandboxError("invalid", `${path} is a directory.`);
      if (info.size > options.maxBytes)
        throw new EnvironmentSandboxError(
          "too_large",
          `${path} is larger than ${options.maxBytes} bytes.`,
        );
      return await box.files.read(full, { format: "bytes" });
    } catch (error) {
      throw translate(error, path);
    }
  }

  async writeFile(environment: string, path: string, content: Uint8Array, context: AdapterContext) {
    const box = await this.box(environment, context.signal);
    try {
      await box.files.write(`${WORKSPACE}/${path}`, content.slice().buffer as ArrayBuffer);
    } catch (error) {
      throw translate(error, path);
    }
  }

  async destroy(environment: string, context: AdapterContext) {
    await this.sdk
      .kill(environment, { ...this.key, signal: context.signal })
      .catch((error: unknown) => {
        const translated = translate(error, "The environment");
        if (translated.code !== "not_found") throw translated;
      });
  }
}
