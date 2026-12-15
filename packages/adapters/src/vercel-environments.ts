import { Readable } from "node:stream";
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
import { Sandbox, Snapshot } from "@vercel/sandbox";

/**
 * Environments on Vercel Sandbox (Apache-2.0 SDK). The image is pinned by
 * digest in Vercel's container registry (`ref@sha256:...`), the repository is
 * the sandbox's git source at the exact commit, and no port is exposed, so an
 * environment only dials out. `network: "none"` is Vercel's deny-all policy,
 * applied after the checkout and on every fork.
 *
 * Vercel clones a git source into a subdirectory of `/vercel/sandbox` named
 * after the repository, as `git clone` would name it. The adapter works out that
 * directory once, when the environment is created, checks the commit there, and
 * carries it in every handle it returns (`<sandbox>/<directory>` for an
 * environment, `<snapshot>/<directory>` for a snapshot), so commands, files,
 * snapshots and forks all use the checkout rather than its parent.
 *
 * A snapshot is Vercel's filesystem snapshot. Taking one stops the sandbox; a
 * persistent sandbox resumes on its next command, so the environment carries
 * on. Forks are new sandboxes started from the snapshot.
 */

const WORKSPACE = "/vercel/sandbox";
const EXIT_TIMED_OUT = 124;
const CHECKOUT_NAME = /^[A-Za-z0-9._-]+$/;

/** The directory `git clone <url>` makes: the last path segment, less `.git`. */
export function vercelCheckoutDirectory(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    throw new EnvironmentSandboxError("invalid", "The repository URL is not valid.");
  }
  const segment = path.replace(/\/+$/, "").split("/").pop() ?? "";
  const name = segment.endsWith(".git") ? segment.slice(0, -4) : segment;
  if (!CHECKOUT_NAME.test(name) || name === "." || name === "..")
    throw new EnvironmentSandboxError(
      "invalid",
      "The repository URL does not name a directory to check out into.",
    );
  return name;
}

/** Splits a handle into the provider's id and the checkout directory it carries. */
function parseHandle(handle: string): { id: string; root: string } {
  const slash = handle.lastIndexOf("/");
  if (slash <= 0 || slash === handle.length - 1)
    throw new EnvironmentSandboxError("not_found", "The environment does not exist.");
  const directory = handle.slice(slash + 1);
  if (!CHECKOUT_NAME.test(directory) || directory === "." || directory === "..")
    throw new EnvironmentSandboxError("not_found", "The environment does not exist.");
  return { id: handle.slice(0, slash), root: `${WORKSPACE}/${directory}` };
}

const directoryOf = (root: string) => root.slice(WORKSPACE.length + 1);

export interface VercelEnvironmentBox {
  name: string;
  runCommand(params: {
    cmd: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    stdin?: Readable;
    signal: AbortSignal;
  }): Promise<{ exitCode: number; stdout(): Promise<string>; stderr(): Promise<string> }>;
  readFileToBuffer(file: { path: string }): Promise<Buffer | null>;
  writeFiles(files: Array<{ path: string; content: Buffer }>): Promise<unknown>;
  fs: {
    readdir(
      path: string,
      options: { withFileTypes: true },
    ): Promise<Array<{ name: string; isDirectory(): boolean; isSymbolicLink(): boolean }>>;
    lstat(path: string): Promise<{ size: number; isDirectory(): boolean }>;
  };
  updateNetworkPolicy(policy: "allow-all" | "deny-all"): Promise<unknown>;
  snapshot(): Promise<{ snapshotId: string }>;
  delete(opts?: { signal?: AbortSignal }): Promise<void>;
}

export type VercelCredentials =
  | { token: string; teamId: string; projectId: string }
  | Record<string, never>;

/** The slice of the SDK this adapter uses; tests pass an offline fake. */
export interface VercelEnvironmentSdk {
  create(params: Record<string, unknown>): Promise<VercelEnvironmentBox>;
  get(params: Record<string, unknown>): Promise<VercelEnvironmentBox>;
  deleteSnapshot(params: Record<string, unknown>): Promise<void>;
}

export const vercelEnvironmentSdk: VercelEnvironmentSdk = {
  create: (params) => Sandbox.create(params as never) as unknown as Promise<VercelEnvironmentBox>,
  get: (params) => Sandbox.get(params as never) as unknown as Promise<VercelEnvironmentBox>,
  deleteSnapshot: async (params) => {
    const signal = params.signal as AbortSignal | undefined;
    await (await Snapshot.get(params as never)).delete({ signal });
  },
};

export interface VercelEnvironmentOptions {
  /** Empty when the deployment runs on Vercel and the SDK reads its OIDC token. */
  credentials?: VercelCredentials;
  maxChildren?: number;
  sdk?: VercelEnvironmentSdk;
}

function translate(error: unknown, what: string): EnvironmentSandboxError {
  if (error instanceof EnvironmentSandboxError) return error;
  const status =
    (error as { response?: { status?: number }; status?: number } | null)?.response?.status ??
    (error as { status?: number } | null)?.status;
  if (status === 404 || (error as { code?: string } | null)?.code === "ENOENT")
    return new EnvironmentSandboxError("not_found", `${what} does not exist.`);
  return new EnvironmentSandboxError(
    "unavailable",
    `Vercel Sandbox could not ${what.toLowerCase()}.`,
  );
}

export class VercelEnvironmentSandbox implements EnvironmentSandboxProvider {
  private readonly sdk: VercelEnvironmentSdk;

  constructor(private readonly options: VercelEnvironmentOptions = {}) {
    this.sdk = options.sdk ?? vercelEnvironmentSdk;
  }

  describe() {
    return {
      id: "vercel-environments",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        snapshot: "filesystem" as const,
        fork: { supported: true, copyOnWrite: false, maxChildren: this.options.maxChildren ?? 10 },
        networkIsolation: true,
        outboundOnly: true,
        regions: [],
      },
    };
  }

  private get credentials() {
    return this.options.credentials ?? {};
  }

  /**
   * Calls that only reach what exists take the caller's signal. Calls that make
   * something (create, snapshot, fork) do not: an aborted request can still
   * make it at the provider, and then nothing would know its id. The service
   * keeps such a call in flight past its deadline and records what it made.
   */
  private async box(
    handle: string,
    signal?: AbortSignal,
  ): Promise<{ box: VercelEnvironmentBox; root: string }> {
    const { id, root } = parseHandle(handle);
    try {
      return { box: await this.sdk.get({ ...this.credentials, name: id, signal }), root };
    } catch (error) {
      throw translate(error, "The environment");
    }
  }

  async create(request: EnvironmentCreateRequest, _context: AdapterContext): Promise<string> {
    const directory = vercelCheckoutDirectory(request.repository.url);
    const root = `${WORKSPACE}/${directory}`;
    let box: VercelEnvironmentBox;
    try {
      box = await this.sdk.create({
        ...this.credentials,
        image: `${request.image.ref}@${request.image.digest}`,
        source: { type: "git", url: request.repository.url, revision: request.repository.commit },
        ports: [],
        persistent: true,
        timeout: request.ttlMs,
        networkPolicy: "allow-all",
      });
    } catch (error) {
      throw translate(error, "Start a sandbox");
    }
    try {
      const head = await box.runCommand({
        cmd: "git",
        args: ["-C", root, "rev-parse", "HEAD"],
        cwd: WORKSPACE,
        env: {},
        signal: AbortSignal.timeout(60_000),
      });
      if (head.exitCode !== 0 || (await head.stdout()).trim() !== request.repository.commit)
        throw new EnvironmentSandboxError(
          "invalid",
          `The sandbox did not check out ${request.repository.commit}.`,
        );
      if (request.network === "none") await box.updateNetworkPolicy("deny-all");
      return `${box.name}/${directory}`;
    } catch (error) {
      await box.delete().catch(() => undefined);
      throw translate(error, "Prepare the environment");
    }
  }

  async snapshot(environment: string, context: AdapterContext) {
    const { box, root } = await this.box(environment, context.signal);
    try {
      const snapshot = await box.snapshot();
      return {
        providerRef: `${snapshot.snapshotId}/${directoryOf(root)}`,
        keeps: "filesystem" as const,
      };
    } catch (error) {
      throw translate(error, "Snapshot the environment");
    }
  }

  async fork(
    snapshot: string,
    request: EnvironmentForkRequest,
    _context: AdapterContext,
  ): Promise<string[]> {
    let source: { id: string; root: string };
    try {
      source = parseHandle(snapshot);
    } catch {
      throw new EnvironmentSandboxError("not_found", "The snapshot does not exist.");
    }
    const settled = await Promise.allSettled(
      Array.from({ length: request.count }, async () => {
        const child = await this.sdk.create({
          ...this.credentials,
          source: { type: "snapshot", snapshotId: source.id },
          ports: [],
          persistent: true,
          timeout: request.ttlMs,
          networkPolicy: request.network === "none" ? "deny-all" : "allow-all",
        });
        return child;
      }),
    );
    const children = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
    const failed = settled.find((s): s is PromiseRejectedResult => s.status === "rejected");
    if (failed) {
      // All or nothing: the children that did start are not left running.
      await Promise.all(children.map((child) => child.delete().catch(() => undefined)));
      throw translate(failed.reason, "Fork the snapshot");
    }
    return children.map((child) => `${child.name}/${directoryOf(source.root)}`);
  }

  async deleteSnapshot(snapshot: string, context: AdapterContext) {
    const slash = snapshot.lastIndexOf("/");
    if (slash <= 0) return;
    try {
      await this.sdk.deleteSnapshot({
        ...this.credentials,
        snapshotId: snapshot.slice(0, slash),
        signal: context.signal,
      });
    } catch (error) {
      const translated = translate(error, "The snapshot");
      if (translated.code !== "not_found") throw translated;
    }
  }

  async exec(
    environment: string,
    request: EnvironmentExecRequest,
    context: AdapterContext,
  ): Promise<EnvironmentExecResult> {
    const { box, root } = await this.box(environment, context.signal);
    const signal = AbortSignal.timeout(request.timeoutMs);
    const started = Date.now();
    const [cmd, ...args] = request.argv;
    try {
      const finished = await box.runCommand({
        cmd: cmd as string,
        args,
        cwd: [root, request.cwd].filter(Boolean).join("/"),
        env: request.env,
        ...(request.stdin !== undefined ? { stdin: Readable.from([request.stdin]) } : {}),
        signal,
      });
      const output: EnvironmentExecResult["output"] = [];
      let room = request.maxOutputBytes;
      for (const [type, text] of [
        ["stdout", await finished.stdout()],
        ["stderr", await finished.stderr()],
      ] as const) {
        if (!text || room <= 0) continue;
        const data =
          Buffer.byteLength(text) > room ? Buffer.from(text).subarray(0, room).toString() : text;
        room -= Buffer.byteLength(data);
        output.push({ type, data });
      }
      return { output, code: finished.exitCode, timedOut: false, durationMs: Date.now() - started };
    } catch (error) {
      if (signal.aborted)
        return {
          output: [],
          code: EXIT_TIMED_OUT,
          timedOut: true,
          durationMs: Date.now() - started,
        };
      throw translate(error, "Run the command");
    }
  }

  async listFiles(
    environment: string,
    path: string,
    context: AdapterContext,
  ): Promise<EnvironmentFileEntry[]> {
    const { box, root } = await this.box(environment, context.signal);
    const dir = [root, path].filter(Boolean).join("/");
    try {
      const entries = await box.fs.readdir(dir, { withFileTypes: true });
      return Promise.all(
        entries.map(async (entry) => {
          const full = [path, entry.name].filter(Boolean).join("/");
          if (entry.isSymbolicLink()) return { path: full, kind: "link" as const, size: 0 };
          if (entry.isDirectory()) return { path: full, kind: "dir" as const, size: 0 };
          return {
            path: full,
            kind: "file" as const,
            size: (await box.fs.lstat(`${root}/${full}`)).size,
          };
        }),
      );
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
    const { box, root } = await this.box(environment, context.signal);
    const full = `${root}/${path}`;
    try {
      const info = await box.fs.lstat(full);
      if (info.isDirectory())
        throw new EnvironmentSandboxError("invalid", `${path} is a directory.`);
      if (info.size > options.maxBytes)
        throw new EnvironmentSandboxError(
          "too_large",
          `${path} is larger than ${options.maxBytes} bytes.`,
        );
      const content = await box.readFileToBuffer({ path: full });
      if (!content) throw new EnvironmentSandboxError("not_found", `${path} does not exist.`);
      return new Uint8Array(content);
    } catch (error) {
      throw translate(error, path);
    }
  }

  async writeFile(environment: string, path: string, content: Uint8Array, context: AdapterContext) {
    const { box, root } = await this.box(environment, context.signal);
    try {
      await box.writeFiles([{ path: `${root}/${path}`, content: Buffer.from(content) }]);
    } catch (error) {
      throw translate(error, path);
    }
  }

  async destroy(environment: string, context: AdapterContext) {
    try {
      await (await this.box(environment, context.signal)).box.delete({ signal: context.signal });
    } catch (error) {
      const translated = translate(error, "The environment");
      if (translated.code !== "not_found") throw translated;
    }
  }
}
