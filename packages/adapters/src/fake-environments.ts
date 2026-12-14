import {
  type AdapterContext,
  type EnvironmentCapabilities,
  type EnvironmentCreateRequest,
  type EnvironmentExecRequest,
  type EnvironmentExecResult,
  type EnvironmentFileEntry,
  type EnvironmentForkRequest,
  EnvironmentSandboxError,
  type EnvironmentSandboxProvider,
} from "@cadre/adapter-kit";

/**
 * A deterministic, offline environment sandbox: each environment is a map of
 * files, a snapshot is a frozen copy, and a fork copies the snapshot. Exec
 * runs a handful of programs (`write`, `cat`, `printenv`, `echo`, `true`,
 * `false`, `sleep`) against the map. It keeps the port's contract, so the
 * conformance suite runs against it and the API's tests drive it.
 */
export class FakeEnvironmentSandbox implements EnvironmentSandboxProvider {
  readonly trees = new Map<string, Map<string, Uint8Array>>();
  readonly snapshots = new Map<string, Map<string, Uint8Array>>();
  readonly network = new Map<string, "none" | "egress">();
  private next = 0;

  constructor(
    private readonly capabilities: EnvironmentCapabilities = {
      snapshot: "memory",
      fork: { supported: true, copyOnWrite: true, maxChildren: 20 },
      networkIsolation: true,
      outboundOnly: true,
      regions: ["local"],
    },
  ) {}

  describe() {
    return {
      id: "fake-environments",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: this.capabilities,
    };
  }

  private tree(ref: string) {
    const tree = this.trees.get(ref);
    if (!tree) throw new EnvironmentSandboxError("not_found", "No such environment.");
    return tree;
  }

  async create(request: EnvironmentCreateRequest, _context: AdapterContext) {
    const ref = `fenv-${++this.next}`;
    this.trees.set(
      ref,
      new Map([
        ["README.md", new TextEncoder().encode(`${request.repository.commit}\n`)],
        [".image", new TextEncoder().encode(`${request.image.ref}@${request.image.digest}`)],
      ]),
    );
    this.network.set(ref, request.network);
    return ref;
  }

  async snapshot(environment: string, _context: AdapterContext) {
    const ref = `fsnap-${++this.next}`;
    this.snapshots.set(ref, new Map(this.tree(environment)));
    this.network.set(ref, this.network.get(environment) ?? "none");
    return { providerRef: ref, keeps: "memory" as const };
  }

  async fork(snapshot: string, request: EnvironmentForkRequest, _context: AdapterContext) {
    const files = this.snapshots.get(snapshot);
    if (!files) throw new EnvironmentSandboxError("not_found", "No such snapshot.");
    return Array.from({ length: request.count }, () => {
      const ref = `fenv-${++this.next}`;
      this.trees.set(ref, new Map(files));
      this.network.set(ref, request.network);
      return ref;
    });
  }

  async deleteSnapshot(snapshot: string, _context: AdapterContext) {
    this.snapshots.delete(snapshot);
  }

  async exec(
    environment: string,
    request: EnvironmentExecRequest,
    context: AdapterContext,
  ): Promise<EnvironmentExecResult> {
    const tree = this.tree(environment);
    const out = (code: number, output: EnvironmentExecResult["output"] = [], timedOut = false) => ({
      output,
      code,
      timedOut,
      durationMs: 1,
    });
    if (context.signal.aborted) throw new EnvironmentSandboxError("unavailable", "Cancelled.");
    const [program, ...args] = request.argv;
    const at = (path: string) => [request.cwd, path].filter(Boolean).join("/");
    switch (program) {
      case "write":
        tree.set(at(args[0] ?? ""), new TextEncoder().encode(args[1] ?? ""));
        return out(0);
      case "cat": {
        if (!args.length)
          return out(0, request.stdin ? [{ type: "stdout", data: request.stdin }] : []);
        const file = tree.get(at(args[0]!));
        return file
          ? out(0, [{ type: "stdout", data: new TextDecoder().decode(file) }])
          : out(1, [{ type: "stderr", data: "no such file\n" }]);
      }
      case "printenv": {
        const value = request.env[args[0] ?? ""];
        return value === undefined ? out(1) : out(0, [{ type: "stdout", data: `${value}\n` }]);
      }
      case "echo":
        return out(0, [{ type: "stdout", data: `${args.join(" ")}\n` }]);
      case "true":
        return out(0);
      case "false":
        return out(1);
      case "sleep":
        return Number(args[0]) * 1000 > request.timeoutMs ? out(137, [], true) : out(0);
      default:
        return out(127, [{ type: "stderr", data: `${program}: not found\n` }]);
    }
  }

  async listFiles(environment: string, path: string, _context: AdapterContext) {
    const tree = this.tree(environment);
    const prefix = path ? `${path}/` : "";
    if (path && tree.has(path)) throw new EnvironmentSandboxError("invalid", `${path} is a file.`);
    const entries = new Map<string, EnvironmentFileEntry>();
    for (const [file, content] of tree) {
      if (!file.startsWith(prefix)) continue;
      const [first, ...rest] = file.slice(prefix.length).split("/");
      const full = `${prefix}${first}`;
      entries.set(
        full,
        rest.length
          ? { path: full, kind: "dir", size: 0 }
          : { path: full, kind: "file", size: content.byteLength },
      );
    }
    if (path && !entries.size)
      throw new EnvironmentSandboxError("not_found", `${path} does not exist.`);
    return [...entries.values()];
  }

  async readFile(
    environment: string,
    path: string,
    _context: AdapterContext,
    options: { maxBytes: number },
  ) {
    const file = this.tree(environment).get(path);
    if (!file) throw new EnvironmentSandboxError("not_found", `${path} does not exist.`);
    if (file.byteLength > options.maxBytes)
      throw new EnvironmentSandboxError(
        "too_large",
        `${path} is larger than ${options.maxBytes} bytes.`,
      );
    return new Uint8Array(file);
  }

  async writeFile(
    environment: string,
    path: string,
    content: Uint8Array,
    _context: AdapterContext,
  ) {
    this.tree(environment).set(path, new Uint8Array(content));
  }

  async destroy(environment: string, _context: AdapterContext) {
    this.trees.delete(environment);
    this.network.delete(environment);
  }
}
