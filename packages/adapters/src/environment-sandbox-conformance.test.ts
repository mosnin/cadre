import type { AdapterContext, EnvironmentSandboxProvider } from "@cadre/adapter-kit";
import { parse } from "shell-quote";
import { describe, expect, it } from "vitest";
import {
  type E2BEnvironmentBox,
  E2BEnvironmentSandbox,
  type E2BEnvironmentSdk,
} from "./e2b-environments.js";
import { FakeEnvironmentSandbox } from "./fake-environments.js";
import {
  type VercelEnvironmentBox,
  VercelEnvironmentSandbox,
  type VercelEnvironmentSdk,
} from "./vercel-environments.js";

/**
 * One contract for every environment adapter, run offline: the in-memory fake,
 * and the E2B and Vercel Sandbox adapters against fakes of their SDKs that
 * keep each vendor's documented behaviour (E2B: fork a running sandbox,
 * pause, kill; Vercel: git source, filesystem snapshots, network policies).
 * The vendor adapters cannot reach their clouds here; these fakes are how
 * they are tested until a deployment runs them for real.
 */

const IMAGE = { ref: "toolchain", digest: `sha256:${"b".repeat(64)}` };
const REPO = { url: "https://github.com/acme/app", commit: "a".repeat(40) };
const ctx = (): AdapterContext => ({
  operationId: "op",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: AbortSignal.timeout(10_000),
});
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytes = (value: string) => new TextEncoder().encode(value);

type Machine = {
  files: Map<string, Uint8Array>;
  internet: boolean;
  alive: boolean;
  paused: boolean;
  /** A background process left running: it writes `counter` each time the machine resumes. */
  counting?: boolean;
};

/** Runs the handful of programs the contract uses against a machine's files. */
function run(
  machine: Machine,
  argv: string[],
  env: Record<string, string>,
  cwd: string,
  root: string,
  stdin?: string,
) {
  const rel = (path: string) => [cwd.slice(root.length + 1), path].filter(Boolean).join("/");
  const [program, ...args] = argv;
  if (program === "printenv") {
    const value = env[args[0] ?? ""];
    return value === undefined ? { code: 1, stdout: "" } : { code: 0, stdout: `${value}\n` };
  }
  if (program === "cat") {
    if (args.length === 0) return { code: 0, stdout: stdin ?? "" };
    const file = machine.files.get(rel(args[0] ?? ""));
    return file ? { code: 0, stdout: text(file) } : { code: 1, stdout: "" };
  }
  if (program === "write") {
    machine.files.set(rel(args[0] ?? ""), bytes(args[1] ?? ""));
    return { code: 0, stdout: "" };
  }
  if (program === "false") return { code: 1, stdout: "" };
  if (program === "start-counter") {
    machine.counting = true;
    machine.files.set(rel("counter"), bytes("0"));
    return { code: 0, stdout: "" };
  }
  return { code: 0, stdout: "" };
}

function list(files: Map<string, Uint8Array>, dir: string) {
  const prefix = dir ? `${dir}/` : "";
  const out = new Map<string, { name: string; dir: boolean; size: number }>();
  for (const [path, content] of files) {
    if (!path.startsWith(prefix)) continue;
    const [name, ...rest] = path.slice(prefix.length).split("/");
    if (name) out.set(name, { name, dir: rest.length > 0, size: content.byteLength });
  }
  if (dir && !out.size)
    throw Object.assign(new Error("not found"), {
      name: "NotFoundError",
      code: "ENOENT",
      status: 404,
    });
  return [...out.values()];
}

const notFound = () =>
  Object.assign(new Error("sandbox not found"), { name: "SandboxNotFoundError", status: 404 });

/**
 * E2B's SDK, offline: sandboxes with files, persistent snapshots that nothing
 * runs, sandboxes started from a template or a snapshot, pause and kill. A
 * paused sandbox that is connected to resumes, and its processes run on.
 */
function fakeE2B(options: { failForkChild?: boolean } = {}) {
  const machines = new Map<string, Machine>();
  const snapshots = new Map<string, { files: Map<string, Uint8Array>; counting?: boolean }>();
  const created: string[] = [];
  let next = 0;
  let fromSnapshot = 0;
  const ROOT = "/home/user/workspace";
  const strip = (path: string) => (path === ROOT ? "" : path.slice(ROOT.length + 1));
  const box = (id: string): E2BEnvironmentBox => ({
    sandboxId: id,
    commands: {
      async run(cmd, opts) {
        const machine = machines.get(id)!;
        if (cmd.startsWith("git clone")) {
          machine.files.set("README.md", bytes("checked out\n"));
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        const tokens = parse(cmd) as Array<string | { op: string }>;
        const redirect = tokens.findIndex((t) => typeof t === "object" && t.op === "<");
        const argv = (redirect >= 0 ? tokens.slice(0, redirect) : tokens) as string[];
        const stdin =
          redirect >= 0
            ? text(machine.files.get(`/abs${tokens[redirect + 1] as string}`) ?? new Uint8Array())
            : undefined;
        const result = run(machine, argv, opts.envs ?? {}, opts.cwd ?? ROOT, ROOT, stdin);
        if (result.stdout) opts.onStdout?.(result.stdout);
        if (result.code !== 0)
          throw Object.assign(new Error("exit"), {
            name: "CommandExitError",
            exitCode: result.code,
          });
        return { exitCode: 0, stdout: result.stdout, stderr: "" };
      },
    },
    files: {
      async list(path) {
        return list(machines.get(id)!.files, strip(path)).map((e) => ({
          name: e.name,
          path: `${path}/${e.name}`,
          type: e.dir ? "dir" : "file",
          size: e.size,
        }));
      },
      async getInfo(path) {
        const file = machines.get(id)!.files.get(strip(path));
        if (!file) throw Object.assign(new Error("missing"), { name: "FileNotFoundError" });
        return { type: "file", size: file.byteLength };
      },
      async read(path) {
        return new Uint8Array(machines.get(id)!.files.get(strip(path))!);
      },
      async write(path, data) {
        const key = path.startsWith(ROOT) ? strip(path) : `/abs${path}`;
        machines.get(id)!.files.set(key, new Uint8Array(data));
      },
      async remove(path) {
        machines.get(id)!.files.delete(`/abs${path}`);
      },
    },
    async updateNetwork(network) {
      machines.get(id)!.internet = network.allowInternetAccess;
    },
  });
  const live = (id: string) => {
    const machine = machines.get(id);
    if (!machine?.alive) throw notFound();
    return machine;
  };
  const resume = (machine: Machine) => {
    if (machine.paused && machine.counting) {
      const count = Number(text(machine.files.get("counter") ?? bytes("0")));
      machine.files.set("counter", bytes(String(count + 1)));
    }
    machine.paused = false;
  };
  // E2B's in-place fork and pause are there too, as in the real SDK; the adapter must not need them.
  const sdk: E2BEnvironmentSdk & {
    fork(id: string, opts: { count: number }): Promise<E2BEnvironmentBox[]>;
    pause(id: string): Promise<boolean>;
  } = {
    async fork(id, opts) {
      const source = live(id);
      if (source.paused) throw new Error("a paused sandbox cannot be forked");
      return Array.from({ length: opts.count }, () => {
        const child = `sbx_${++next}`;
        machines.set(child, { ...source, files: new Map(source.files), paused: false });
        created.push(child);
        return box(child);
      });
    },
    async pause(id) {
      live(id).paused = true;
      return true;
    },
    async create(template, opts) {
      expect(opts.network.allowPublicTraffic).toBe(false);
      const image = snapshots.get(template);
      if (!image && template.startsWith("snap_"))
        throw Object.assign(new Error("template not found"), { name: "NotFoundError" });
      if (!image) expect(template).toBe("toolchain-template");
      else if (options.failForkChild && ++fromSnapshot % 3 === 0) throw new Error("no capacity");
      const id = `sbx_${++next}`;
      machines.set(id, {
        files: new Map(image?.files),
        internet: opts.allowInternetAccess,
        alive: true,
        paused: false,
        counting: image?.counting,
      });
      created.push(id);
      return box(id);
    },
    async connect(id) {
      resume(live(id));
      return box(id);
    },
    async createSnapshot(id) {
      const source = live(id);
      const snapshotId = `snap_${++next}`;
      snapshots.set(snapshotId, { files: new Map(source.files), counting: source.counting });
      return { snapshotId };
    },
    async deleteSnapshot(id) {
      return snapshots.delete(id);
    },
    async kill(id) {
      const machine = machines.get(id);
      if (!machine?.alive) return false;
      machine.alive = false;
      return true;
    },
  };
  return { sdk, machines, snapshots, created };
}

/**
 * Vercel Sandbox's SDK, offline: a git source cloned into a subdirectory named
 * after the repository (as the pinned SDK 5.3.1 does), filesystem snapshots that
 * stop the sandbox, network policies.
 */
function fakeVercel(options: { failForkChild?: boolean } = {}) {
  const machines = new Map<string, Machine & { stopped: boolean }>();
  const snapshots = new Map<string, Map<string, Uint8Array>>();
  let next = 0;
  let forks = 0;
  const ROOT = "/vercel/sandbox";
  const CHECKOUT = "app";
  const strip = (path: string) => (path === ROOT ? "" : path.slice(ROOT.length + 1));
  const box = (name: string): VercelEnvironmentBox => {
    const machine = () => {
      const m = machines.get(name);
      if (!m?.alive) throw notFound();
      // A persistent sandbox resumes on the first call that needs it.
      m.stopped = false;
      return m;
    };
    return {
      name,
      async runCommand(params) {
        const m = machine();
        if (params.cmd === "git") {
          // Only the checkout is a repository; its parent is not.
          const inCheckout = params.args[0] === "-C" && params.args[1] === `${ROOT}/${CHECKOUT}`;
          return inCheckout
            ? { exitCode: 0, stdout: async () => `${REPO.commit}\n`, stderr: async () => "" }
            : { exitCode: 128, stdout: async () => "", stderr: async () => "not a git repository" };
        }
        let stdin: string | undefined;
        if (params.stdin)
          for await (const chunk of params.stdin) stdin = (stdin ?? "") + String(chunk);
        const result = run(m, [params.cmd, ...params.args], params.env, params.cwd, ROOT, stdin);
        return { exitCode: result.code, stdout: async () => result.stdout, stderr: async () => "" };
      },
      async readFileToBuffer(file) {
        const content = machine().files.get(strip(file.path));
        return content ? Buffer.from(content) : null;
      },
      async writeFiles(files) {
        for (const file of files)
          machine().files.set(strip(file.path), new Uint8Array(file.content));
      },
      fs: {
        async readdir(path) {
          return list(machine().files, strip(path)).map((e) => ({
            name: e.name,
            isDirectory: () => e.dir,
            isSymbolicLink: () => false,
          }));
        },
        async lstat(path) {
          const m = machine();
          const file = m.files.get(strip(path));
          if (file) return { size: file.byteLength, isDirectory: () => false };
          list(m.files, strip(path));
          return { size: 0, isDirectory: () => true };
        },
      },
      async updateNetworkPolicy(policy) {
        machine().internet = policy === "allow-all";
      },
      async snapshot() {
        const m = machine();
        const id = `snap_${++next}`;
        snapshots.set(id, new Map(m.files));
        m.stopped = true;
        return { snapshotId: id };
      },
      async delete() {
        const m = machines.get(name);
        if (!m?.alive) throw notFound();
        m.alive = false;
      },
    };
  };
  const sdk: VercelEnvironmentSdk = {
    async create(params) {
      expect(params.ports).toEqual([]);
      const source = params.source as { type: string; snapshotId?: string; revision?: string };
      let files = new Map<string, Uint8Array>();
      if (source.type === "snapshot") {
        if (options.failForkChild && ++forks === 2) throw new Error("no capacity");
        const snapshot = snapshots.get(source.snapshotId!);
        if (!snapshot) throw notFound();
        files = new Map(snapshot);
      } else {
        expect(params.image).toBe(`${IMAGE.ref}@${IMAGE.digest}`);
        expect(source.revision).toBe(REPO.commit);
        files.set(`${CHECKOUT}/README.md`, bytes("checked out\n"));
      }
      const name = `vsb_${++next}`;
      machines.set(name, {
        files,
        internet: params.networkPolicy === "allow-all",
        alive: true,
        paused: false,
        stopped: false,
      });
      return box(name);
    },
    async get(params) {
      const machine = machines.get(params.name as string);
      if (!machine?.alive) throw notFound();
      return box(params.name as string);
    },
    async deleteSnapshot(params) {
      if (!snapshots.delete(params.snapshotId as string)) throw notFound();
    },
  };
  return { sdk, machines, snapshots };
}

type Subject = {
  provider: EnvironmentSandboxProvider;
  /** Whether the provider's machine for `ref` can reach the internet; null when it does not exist. */
  internet: (ref: string) => boolean | null;
};

function conformance(name: string, make: () => Subject) {
  describe(`${name}: the environment sandbox contract`, () => {
    it("creates, snapshots and forks independent children that keep what the parent held", async () => {
      const { provider } = make();
      const parent = await provider.create(
        { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      await provider.writeFile(parent, "notes/a.txt", bytes("one"), ctx());
      const snapshot = await provider.snapshot(parent, ctx());
      expect(["memory", "filesystem"]).toContain(snapshot.keeps);
      const children = await provider.fork(
        snapshot.providerRef,
        { count: 2, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      expect(new Set(children).size).toBe(2);
      expect(children).not.toContain(parent);
      expect(
        text(await provider.readFile(children[0]!, "notes/a.txt", ctx(), { maxBytes: 100 })),
      ).toBe("one");
      await provider.writeFile(children[0]!, "notes/a.txt", bytes("changed"), ctx());
      expect(
        text(await provider.readFile(children[1]!, "notes/a.txt", ctx(), { maxBytes: 100 })),
      ).toBe("one");
      expect(text(await provider.readFile(parent, "notes/a.txt", ctx(), { maxBytes: 100 }))).toBe(
        "one",
      );
      expect(await provider.listFiles(children[0]!, "notes", ctx())).toEqual([
        { path: "notes/a.txt", kind: "file", size: 7 },
      ]);
    });

    it("runs a process with its variables, in its directory, and reports its exit", async () => {
      const { provider } = make();
      const env = await provider.create(
        { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      const request = { cwd: "", env: { TOKEN: "t-1" }, timeoutMs: 5_000, maxOutputBytes: 1_000 };
      const printed = await provider.exec(env, { ...request, argv: ["printenv", "TOKEN"] }, ctx());
      expect(printed).toMatchObject({ code: 0, timedOut: false });
      expect(printed.output.map((o) => o.data).join("")).toBe("t-1\n");
      expect((await provider.exec(env, { ...request, argv: ["false"] }, ctx())).code).toBe(1);
      await provider.exec(env, { ...request, cwd: "sub", argv: ["write", "b.txt", "two"] }, ctx());
      expect(text(await provider.readFile(env, "sub/b.txt", ctx(), { maxBytes: 100 }))).toBe("two");
      const piped = await provider.exec(
        env,
        { ...request, argv: ["cat"], stdin: "from stdin" },
        ctx(),
      );
      expect(piped.output.map((o) => o.data).join("")).toBe("from stdin");
    });

    it("refuses a file over the size asked for, and answers not found for what is not there", async () => {
      const { provider } = make();
      const env = await provider.create(
        { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      await provider.writeFile(env, "big.txt", bytes("0123456789"), ctx());
      await expect(provider.readFile(env, "big.txt", ctx(), { maxBytes: 4 })).rejects.toMatchObject(
        { code: "too_large" },
      );
      await expect(
        provider.readFile(env, "missing.txt", ctx(), { maxBytes: 4 }),
      ).rejects.toMatchObject({ code: "not_found" });
      await provider.destroy(env, ctx());
      await provider.destroy(env, ctx());
      await expect(
        provider.readFile(env, "big.txt", ctx(), { maxBytes: 100 }),
      ).rejects.toMatchObject({ code: "not_found" });
    });

    it("keeps network none on the environment and on every fork of it", async () => {
      const { provider, internet } = make();
      const env = await provider.create(
        { image: IMAGE, repository: REPO, network: "none", ttlMs: 60_000 },
        ctx(),
      );
      expect(internet(env)).toBe(false);
      const snapshot = await provider.snapshot(env, ctx());
      const [child] = await provider.fork(
        snapshot.providerRef,
        { count: 1, network: "none", ttlMs: 60_000 },
        ctx(),
      );
      expect(internet(child!)).toBe(false);
      const open = await provider.create(
        { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      expect(internet(open)).toBe(true);
    });

    it("forks nothing from a deleted snapshot", async () => {
      const { provider } = make();
      const env = await provider.create(
        { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
        ctx(),
      );
      const snapshot = await provider.snapshot(env, ctx());
      await provider.deleteSnapshot(snapshot.providerRef, ctx());
      await provider.deleteSnapshot(snapshot.providerRef, ctx());
      await expect(
        provider.fork(snapshot.providerRef, { count: 1, network: "egress", ttlMs: 60_000 }, ctx()),
      ).rejects.toMatchObject({ code: "not_found" });
    });
  });
}

conformance("the fake", () => {
  const provider = new FakeEnvironmentSandbox();
  return {
    provider,
    internet: (ref) => (provider.network.has(ref) ? provider.network.get(ref) === "egress" : null),
  };
});

conformance("E2B (offline SDK)", () => {
  const cloud = fakeE2B();
  const provider = new E2BEnvironmentSandbox({
    apiKey: "e2b-test",
    templates: { [`${IMAGE.ref}@${IMAGE.digest}`]: "toolchain-template" },
    sdk: cloud.sdk,
  });
  return { provider, internet: (ref) => cloud.machines.get(ref)?.internet ?? null };
});

conformance("Vercel Sandbox (offline SDK)", () => {
  const cloud = fakeVercel();
  const provider = new VercelEnvironmentSandbox({ sdk: cloud.sdk });
  return { provider, internet: (ref) => cloud.machines.get(sandboxOf(ref))?.internet ?? null };
});

describe("E2B environments", () => {
  it("passes the caller's signal to calls that reach what exists, never to calls that make something", async () => {
    const cloud = fakeE2B();
    const seen: Array<[string, AbortSignal | undefined]> = [];
    const sdk = {
      ...cloud.sdk,
      create: (template: string, opts: Parameters<typeof cloud.sdk.create>[1]) => {
        seen.push(["create", (opts as { signal?: AbortSignal }).signal]);
        return cloud.sdk.create(template, opts);
      },
      connect: (id: string, opts: Parameters<typeof cloud.sdk.connect>[1]) => {
        seen.push(["connect", opts.signal]);
        return cloud.sdk.connect(id, opts);
      },
      kill: (id: string, opts: Parameters<typeof cloud.sdk.kill>[1]) => {
        seen.push(["kill", opts.signal]);
        return cloud.sdk.kill(id, opts);
      },
    };
    const provider = new E2BEnvironmentSandbox({
      apiKey: "e2b-test",
      templates: { [`${IMAGE.ref}@${IMAGE.digest}`]: "toolchain-template" },
      sdk,
    });
    const context = ctx();
    const env = await provider.create(
      { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
      context,
    );
    await provider.readFile(env, "README.md", context, { maxBytes: 100 });
    await provider.destroy(env, context);
    expect(seen.filter(([call]) => call === "create").every(([, s]) => s === undefined)).toBe(true);
    expect(seen.filter(([call]) => call !== "create").map(([, s]) => s)).toEqual(
      expect.arrayContaining([context.signal]),
    );
    expect(seen.find(([call]) => call === "kill")?.[1]).toBe(context.signal);
  });

  it("refuses an image the deployment has no template for, and starts nothing", async () => {
    const cloud = fakeE2B();
    const provider = new E2BEnvironmentSandbox({
      apiKey: "e2b-test",
      templates: {},
      sdk: cloud.sdk,
    });
    await expect(
      provider.create({ image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 }, ctx()),
    ).rejects.toMatchObject({ code: "unsupported" });
    expect(cloud.created).toEqual([]);
  });

  it("starts every child of a snapshot from the same state, however many forks came before", async () => {
    const cloud = fakeE2B();
    const provider = new E2BEnvironmentSandbox({
      apiKey: "e2b-test",
      templates: { [`${IMAGE.ref}@${IMAGE.digest}`]: "toolchain-template" },
      sdk: cloud.sdk,
    });
    const env = await provider.create(
      { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
      ctx(),
    );
    // A process the attempt left running, which moves on whenever its sandbox runs.
    await provider.exec(
      env,
      { argv: ["start-counter"], cwd: "", env: {}, timeoutMs: 1_000, maxOutputBytes: 1_000 },
      ctx(),
    );
    const snapshot = await provider.snapshot(env, ctx());
    const children: string[] = [];
    for (let i = 0; i < 4; i++)
      children.push(
        ...(await provider.fork(
          snapshot.providerRef,
          { count: i === 3 ? 3 : 1, network: "egress", ttlMs: 60_000 },
          ctx(),
        )),
      );
    const counters = await Promise.all(
      children.map(async (child) =>
        text(await provider.readFile(child, "counter", ctx(), { maxBytes: 100 })),
      ),
    );
    expect(counters).toEqual(Array(6).fill(counters[0]));
    await provider.deleteSnapshot(snapshot.providerRef, ctx());
    expect(cloud.snapshots.has(snapshot.providerRef)).toBe(false);
    await provider.deleteSnapshot(snapshot.providerRef, ctx());
  });

  it("takes down the children that started when one of them did not", async () => {
    const cloud = fakeE2B({ failForkChild: true });
    const provider = new E2BEnvironmentSandbox({
      apiKey: "e2b-test",
      templates: { [`${IMAGE.ref}@${IMAGE.digest}`]: "toolchain-template" },
      sdk: cloud.sdk,
    });
    const env = await provider.create(
      { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
      ctx(),
    );
    const snapshot = await provider.snapshot(env, ctx());
    const before = new Set(cloud.created);
    await expect(
      provider.fork(snapshot.providerRef, { count: 3, network: "egress", ttlMs: 60_000 }, ctx()),
    ).rejects.toMatchObject({ code: "unavailable" });
    const started = cloud.created.filter((id) => !before.has(id));
    expect(started).toHaveLength(2);
    expect(started.every((id) => !cloud.machines.get(id)!.alive)).toBe(true);
  });
});

/** A Vercel handle is `<sandbox>/<checkout directory>`. */
const sandboxOf = (handle: string) => handle.slice(0, handle.lastIndexOf("/"));

describe("Vercel Sandbox environments", () => {
  it("works in the subdirectory the git source was cloned into, in the environment and its forks", async () => {
    const cloud = fakeVercel();
    const provider = new VercelEnvironmentSandbox({ sdk: cloud.sdk });
    const env = await provider.create(
      {
        image: IMAGE,
        repository: { ...REPO, url: `${REPO.url}.git` },
        network: "egress",
        ttlMs: 60_000,
      },
      ctx(),
    );
    expect(cloud.machines.get(sandboxOf(env))?.alive).toBe(true);
    expect((await provider.listFiles(env, "", ctx())).map((e) => e.path)).toEqual(["README.md"]);
    const cat = await provider.exec(
      env,
      { argv: ["cat", "README.md"], cwd: "", env: {}, timeoutMs: 1_000, maxOutputBytes: 100 },
      ctx(),
    );
    expect(cat.output).toEqual([{ type: "stdout", data: "checked out\n" }]);
    await provider.writeFile(env, "notes.txt", bytes("kept"), ctx());
    expect(cloud.machines.get(sandboxOf(env))!.files.has("app/notes.txt")).toBe(true);
    const snapshot = await provider.snapshot(env, ctx());
    const [child] = await provider.fork(
      snapshot.providerRef,
      { count: 1, network: "egress", ttlMs: 60_000 },
      ctx(),
    );
    expect(text(await provider.readFile(child!, "notes.txt", ctx(), { maxBytes: 10 }))).toBe(
      "kept",
    );
    await provider.deleteSnapshot(snapshot.providerRef, ctx());
    expect(cloud.snapshots.size).toBe(0);
  });

  it("refuses a repository URL that names no directory to clone into", async () => {
    const provider = new VercelEnvironmentSandbox({ sdk: fakeVercel().sdk });
    await expect(
      provider.create(
        {
          image: IMAGE,
          repository: { ...REPO, url: "https://github.com/" },
          network: "egress",
          ttlMs: 60_000,
        },
        ctx(),
      ),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("takes down the children that started when one of them did not", async () => {
    const cloud = fakeVercel({ failForkChild: true });
    const provider = new VercelEnvironmentSandbox({ sdk: cloud.sdk });
    const env = await provider.create(
      { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
      ctx(),
    );
    const snapshot = await provider.snapshot(env, ctx());
    await expect(
      provider.fork(snapshot.providerRef, { count: 3, network: "egress", ttlMs: 60_000 }, ctx()),
    ).rejects.toMatchObject({ code: "unavailable" });
    const children = [...cloud.machines.entries()].filter(([name]) => name !== sandboxOf(env));
    expect(children.length).toBeGreaterThan(0);
    expect(children.every(([, machine]) => !machine.alive)).toBe(true);
  });

  it("carries on with the parent after a snapshot stopped it", async () => {
    const cloud = fakeVercel();
    const provider = new VercelEnvironmentSandbox({ sdk: cloud.sdk });
    const env = await provider.create(
      { image: IMAGE, repository: REPO, network: "egress", ttlMs: 60_000 },
      ctx(),
    );
    await provider.snapshot(env, ctx());
    expect(cloud.machines.get(sandboxOf(env))!.stopped).toBe(true);
    await provider.writeFile(env, "after.txt", bytes("yes"), ctx());
    expect(text(await provider.readFile(env, "after.txt", ctx(), { maxBytes: 10 }))).toBe("yes");
  });
});
