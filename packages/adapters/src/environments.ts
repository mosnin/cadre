import { createHash, randomUUID } from "node:crypto";
import {
  type AdapterContext,
  type EnvironmentCapabilities,
  type EnvironmentFileEntry,
  EnvironmentSandboxError,
  type EnvironmentSandboxProvider,
} from "@cadre/adapter-kit";
import { getLogger } from "@cadre/logging";

/**
 * Environments as values, on Cadre's hosted sandboxes.
 *
 * An environment is a repository at one commit on a pinned image, addressed by
 * a digest over its canonical value, the same value and digest Symbolic's
 * environments package uses, so a recorded digest names the same environment
 * on either side. Environments are snapshotted and forked into independent
 * children for search. They belong to an agent in a space: every row is read
 * through `(spaceId, botId)`, and an id from another agent answers not found.
 *
 * Every call that makes something (create, snapshot, fork, delete, destroy)
 * takes an idempotency key, scoped to the agent; a repeat of a finished key
 * answers with the first result and makes nothing.
 */

export type EnvironmentNetwork = "none" | "egress";

export interface EnvironmentSpec {
  repository: { url: string; commit: string };
  image: { ref: string; digest: string | null };
  fixture: { ref: string; digest: string } | null;
  secrets: Array<{ name: string; ref: string }>;
  network: EnvironmentNetwork;
}

export type EnvironmentErrorStatus = 400 | 404 | 409 | 413 | 501 | 503;

/** What the route answers with; the router turns `status` into the HTTP status. */
export class EnvironmentRouteError extends Error {
  constructor(
    readonly status: EnvironmentErrorStatus,
    message: string,
  ) {
    super(message);
    this.name = "EnvironmentRouteError";
  }
}

const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;
const SECRET_REF = /^[a-z][a-z0-9+.-]{0,31}:[^\s]{1,512}$/;
const RESERVED = new Set([
  "PATH",
  "HOME",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "NODE_OPTIONS",
  "SHELL",
  "PWD",
  "TMPDIR",
]);
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Loader variables decide what a process loads before it runs; a caller never sets one. */
const LOADER = /^(LD_|DYLD_)/;

function invalid(message: string): never {
  throw new EnvironmentRouteError(400, message);
}

/**
 * Checks a value from outside and returns it in canonical order. The same
 * rules as Symbolic's `readEnvironmentSpec`, except that a repository is
 * always https here: a hosted sandbox has no files of the caller's to read.
 */
export function readEnvironmentSpec(input: unknown): EnvironmentSpec {
  const raw = input as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    invalid("An environment is an object.");
  const repository = raw.repository as Record<string, unknown> | undefined;
  if (!repository || typeof repository.url !== "string" || !repository.url)
    invalid("repository.url is required.");
  const url = repository.url;
  if (url.startsWith("-") || /\s/.test(url) || [...url].some((c) => c.charCodeAt(0) < 0x20))
    invalid("repository.url is an https URL.");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    invalid("repository.url is an https URL.");
  }
  if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password)
    invalid("repository.url is an https URL, with no credentials in it.");
  if (typeof repository.commit !== "string" || !COMMIT.test(repository.commit))
    invalid("repository.commit is a full 40 character commit.");
  const image = raw.image as Record<string, unknown> | undefined;
  if (!image || typeof image.ref !== "string" || !image.ref) invalid("image.ref is required.");
  const imageDigest = image.digest ?? null;
  if (imageDigest !== null && (typeof imageDigest !== "string" || !SHA256.test(imageDigest)))
    invalid("image.digest is sha256:<64 hex>.");
  let fixture: EnvironmentSpec["fixture"] = null;
  if (raw.fixture !== undefined && raw.fixture !== null) {
    const f = raw.fixture as Record<string, unknown>;
    if (
      typeof f.ref !== "string" ||
      !f.ref ||
      typeof f.digest !== "string" ||
      !SHA256.test(f.digest)
    )
      invalid("fixture has a ref and a sha256 digest.");
    fixture = { ref: f.ref, digest: f.digest };
  }
  const secretsRaw = raw.secrets ?? [];
  if (!Array.isArray(secretsRaw)) invalid("secrets is a list of references.");
  const seen = new Set<string>();
  const secrets = secretsRaw.map((entry) => {
    const s = entry as Record<string, unknown> | null;
    if (!s || typeof s.name !== "string" || !SECRET_NAME.test(s.name))
      invalid("A secret's name is an upper case variable name.");
    if (RESERVED.has(s.name)) invalid(`${s.name} cannot be a secret: it decides what runs.`);
    if (typeof s.ref !== "string" || !SECRET_REF.test(s.ref))
      invalid(`Secret ${s.name} needs a reference, never a value.`);
    if (seen.has(s.name)) invalid(`Secret ${s.name} is listed twice.`);
    seen.add(s.name);
    return { name: s.name, ref: s.ref };
  });
  secrets.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const network = raw.network ?? "none";
  if (network !== "none" && network !== "egress") invalid("network is none or egress.");
  return {
    repository: { url, commit: repository.commit },
    image: { ref: image.ref, digest: imageDigest as string | null },
    fixture,
    secrets,
    network,
  };
}

/** Canonical JSON: keys sorted at every level, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function environmentDigest(spec: EnvironmentSpec): string {
  return `env:sha256:${createHash("sha256").update(canonicalJson(spec)).digest("hex")}`;
}

/** A path inside the environment's workspace, as `a/b`, or a 400. `""` is the workspace itself. */
export function environmentPath(path: unknown): string {
  if (typeof path !== "string" || path.length > 4096 || path.includes("\0"))
    invalid("A path is a string inside the environment.");
  if (path.startsWith("/")) invalid("The path leaves the environment.");
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (parts.includes("..")) invalid("The path leaves the environment.");
  return parts.join("/");
}

/** Variables for one process. Names are plain, loader variables are refused. */
export function environmentVariables(env: unknown): Record<string, string> {
  if (env === undefined || env === null) return {};
  if (typeof env !== "object" || Array.isArray(env)) invalid("env is an object of strings.");
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env as Record<string, unknown>)) {
    if (!VARIABLE.test(name)) invalid(`${name.slice(0, 64)} is not a variable name.`);
    if (LOADER.test(name)) invalid(`${name} cannot be set: it decides what a process loads.`);
    if (typeof value !== "string" || value.includes("\0")) invalid(`${name} is a string.`);
    out[name] = value;
  }
  return out;
}

// Storage -----------------------------------------------------------------------------------

export interface EnvironmentScope {
  spaceId: string;
  botId: string;
}

export interface EnvironmentRow {
  id: string;
  kind: "environment" | "snapshot";
  providerRef: string;
  digest: string;
  network: EnvironmentNetwork;
  /** For a fork, the snapshot it came from; for a snapshot, the environment it was taken of. */
  parentId: string | null;
  keeps: "memory" | "filesystem" | null;
  expiresAt: Date;
  createdAt: Date;
  /** When the reaper released it at the provider, after it expired. */
  reapedAt: Date | null;
}

export type EnvironmentOperation =
  | { state: "new"; token: string }
  | { state: "pending" }
  | { state: "done"; result: unknown };

/**
 * A claim not renewed for this long belongs to a process that died holding
 * it, and the key may be tried again. Work still running renews its claim
 * well inside this.
 */
export const STALE_CLAIM_MS = 15 * 60_000;
const CLAIM_HEARTBEAT_MS = 5 * 60_000;

export interface EnvironmentStore {
  /**
   * Claims `(scope, route, key)`. A finished claim answers with its result; a
   * live one with pending. A new or taken-over claim carries a fresh token,
   * and only that token may renew, finish or abandon it.
   */
  begin(scope: EnvironmentScope, route: string, key: string): Promise<EnvironmentOperation>;
  /** Keeps a claim from going stale while its work runs. False if it was taken over. */
  renew(scope: EnvironmentScope, route: string, key: string, token: string): Promise<boolean>;
  /** False if the claim was taken over: the result is then not the key's. */
  finish(
    scope: EnvironmentScope,
    route: string,
    key: string,
    token: string,
    result: unknown,
  ): Promise<boolean>;
  /** Releases a claim whose work failed, so the same key can be tried again. Only the claim's own. */
  abandon(scope: EnvironmentScope, route: string, key: string, token: string): Promise<void>;
  /** Expires rows of the scope now, so the reaper releases them at the provider. */
  expire(scope: EnvironmentScope, ids: string[], at: Date): Promise<void>;
  /**
   * Holds room for `count` environments, atomically for the scope: live
   * environments and unexpired holds together stay at or under `max`. Null
   * when there is no room. A hold lapses at `until`, so a crashed caller's
   * hold does not keep the room forever.
   */
  reserve(
    scope: EnvironmentScope,
    count: number,
    max: number,
    now: Date,
    until: Date,
  ): Promise<string | null>;
  /** Keeps a hold for work still running until `until`. False when the hold is gone. */
  renewReservation(scope: EnvironmentScope, reservation: string, until: Date): Promise<boolean>;
  release(scope: EnvironmentScope, reservation: string): Promise<void>;
  /**
   * Saves rows and, in the same write, gives up the hold they were made under.
   * With `limit`, the count is checked again atomically for the scope: if the
   * live environments, the other holds and these rows would pass `max`, the
   * rows are saved already expired at `now`, so the reaper releases them, and
   * the answer is false.
   */
  insert(
    scope: EnvironmentScope,
    rows: EnvironmentRow[],
    reservation?: string,
    limit?: { max: number; now: Date },
  ): Promise<boolean>;
  /** A row of the scope whether or not it has expired. */
  get(
    scope: EnvironmentScope,
    kind: EnvironmentRow["kind"],
    id: string,
  ): Promise<EnvironmentRow | null>;
  remove(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string): Promise<boolean>;
  /**
   * Up to `limit` expired rows nobody has reaped, across scopes, each leased
   * to this caller until `leaseUntil` so two reapers do not take the same one.
   */
  claimExpired(
    now: Date,
    limit: number,
    leaseUntil: Date,
  ): Promise<Array<EnvironmentRow & EnvironmentScope>>;
  markReaped(id: string, at: Date): Promise<void>;
  appendLog(scope: EnvironmentScope, id: string, line: string): Promise<void>;
  logs(scope: EnvironmentScope, id: string): Promise<string[]>;
}

const MAX_LOG_LINES = 200;

/** In memory, for tests and a single process. Its rules are the database's. */
export class MemoryEnvironmentStore implements EnvironmentStore {
  constructor(private readonly now: () => Date = () => new Date()) {}

  private readonly operations = new Map<
    string,
    { done: boolean; result: unknown; token: string; claimedAt: Date }
  >();
  private readonly rows = new Map<
    string,
    EnvironmentRow & EnvironmentScope & { lines: string[]; leasedUntil: Date | null }
  >();
  private readonly holds = new Map<string, EnvironmentScope & { count: number; until: Date }>();
  private opKey = (scope: EnvironmentScope, route: string, key: string) =>
    JSON.stringify([scope.spaceId, scope.botId, route, key]);
  private same = (a: EnvironmentScope, b: EnvironmentScope) =>
    a.spaceId === b.spaceId && a.botId === b.botId;
  private owned(scope: EnvironmentScope, id: string) {
    const row = this.rows.get(id);
    return row && this.same(row, scope) ? row : null;
  }
  private plain(
    row: EnvironmentRow & EnvironmentScope & { lines: string[]; leasedUntil: Date | null },
  ) {
    const { lines: _l, leasedUntil: _u, ...out } = row;
    return out;
  }

  async begin(scope: EnvironmentScope, route: string, key: string): Promise<EnvironmentOperation> {
    const id = this.opKey(scope, route, key);
    const existing = this.operations.get(id);
    if (existing?.done) return { state: "done", result: structuredClone(existing.result) };
    const now = this.now();
    if (existing && existing.claimedAt.getTime() > now.getTime() - STALE_CLAIM_MS)
      return { state: "pending" };
    const token = randomUUID();
    this.operations.set(id, { done: false, result: null, token, claimedAt: now });
    return { state: "new", token };
  }
  private claim(scope: EnvironmentScope, route: string, key: string, token: string) {
    const existing = this.operations.get(this.opKey(scope, route, key));
    return existing && !existing.done && existing.token === token ? existing : null;
  }
  async renew(scope: EnvironmentScope, route: string, key: string, token: string) {
    const claim = this.claim(scope, route, key, token);
    if (claim) claim.claimedAt = this.now();
    return Boolean(claim);
  }
  async finish(
    scope: EnvironmentScope,
    route: string,
    key: string,
    token: string,
    result: unknown,
  ) {
    const claim = this.claim(scope, route, key, token);
    if (!claim) return false;
    claim.done = true;
    claim.result = structuredClone(result);
    return true;
  }
  async abandon(scope: EnvironmentScope, route: string, key: string, token: string) {
    if (this.claim(scope, route, key, token)) this.operations.delete(this.opKey(scope, route, key));
  }
  async expire(scope: EnvironmentScope, ids: string[], at: Date) {
    for (const id of ids) {
      const row = this.owned(scope, id);
      if (row && !row.reapedAt && row.expiresAt > at) row.expiresAt = at;
    }
  }
  async reserve(scope: EnvironmentScope, count: number, max: number, now: Date, until: Date) {
    // No await between the count and the hold: one caller at a time sees the room.
    let held = 0;
    for (const row of this.rows.values())
      if (
        this.same(row, scope) &&
        row.kind === "environment" &&
        row.expiresAt > now &&
        !row.reapedAt
      )
        held++;
    for (const hold of this.holds.values())
      if (this.same(hold, scope) && hold.until > now) held += hold.count;
    if (held + count > max) return null;
    const id = randomUUID();
    this.holds.set(id, { ...scope, count, until });
    return id;
  }
  async renewReservation(scope: EnvironmentScope, reservation: string, until: Date) {
    const hold = this.holds.get(reservation);
    if (!hold || !this.same(hold, scope)) return false;
    hold.until = until;
    return true;
  }
  async release(scope: EnvironmentScope, reservation: string) {
    const hold = this.holds.get(reservation);
    if (hold && this.same(hold, scope)) this.holds.delete(reservation);
  }
  async insert(
    scope: EnvironmentScope,
    rows: EnvironmentRow[],
    reservation?: string,
    limit?: { max: number; now: Date },
  ) {
    // No await between the count and the write, as in reserve.
    let fits = true;
    if (limit) {
      let held = 0;
      for (const row of this.rows.values())
        if (
          this.same(row, scope) &&
          row.kind === "environment" &&
          row.expiresAt > limit.now &&
          !row.reapedAt
        )
          held++;
      for (const [id, hold] of this.holds)
        if (id !== reservation && this.same(hold, scope) && hold.until > limit.now)
          held += hold.count;
      const adding = rows.filter(
        (row) => row.kind === "environment" && row.expiresAt > limit.now,
      ).length;
      fits = held + adding <= limit.max;
    }
    for (const row of rows)
      this.rows.set(row.id, {
        ...row,
        ...(fits || !limit ? {} : { expiresAt: limit.now }),
        ...scope,
        lines: [],
        leasedUntil: null,
      });
    if (reservation) await this.release(scope, reservation);
    return fits;
  }
  async get(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const row = this.owned(scope, id);
    if (!row || row.kind !== kind) return null;
    const { spaceId: _s, botId: _b, ...out } = this.plain(row);
    return out;
  }
  async remove(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: string) {
    const row = this.owned(scope, id);
    if (!row || row.kind !== kind) return false;
    return this.rows.delete(id);
  }
  async claimExpired(now: Date, limit: number, leaseUntil: Date) {
    const out: Array<EnvironmentRow & EnvironmentScope> = [];
    for (const row of this.rows.values()) {
      if (out.length >= limit) break;
      if (row.expiresAt > now || row.reapedAt || (row.leasedUntil && row.leasedUntil > now))
        continue;
      row.leasedUntil = leaseUntil;
      out.push(this.plain(row));
    }
    return out;
  }
  async markReaped(id: string, at: Date) {
    const row = this.rows.get(id);
    if (row) row.reapedAt = at;
  }
  async appendLog(scope: EnvironmentScope, id: string, line: string) {
    const row = this.owned(scope, id);
    if (row) row.lines = [...row.lines, line].slice(-MAX_LOG_LINES);
  }
  async logs(scope: EnvironmentScope, id: string) {
    return [...(this.owned(scope, id)?.lines ?? [])];
  }
}

// The service --------------------------------------------------------------------------------

export interface EnvironmentServiceOptions {
  provider: EnvironmentSandboxProvider;
  store: EnvironmentStore;
  /** How long an environment lives if nobody destroys it. Default one hour. */
  ttlMs?: number;
  /** Live environments one agent may hold. Default 64. */
  maxLive?: number;
  now?: () => Date;
  newId?: (kind: EnvironmentRow["kind"]) => string;
  /** How long a call that makes something may take before the route answers. Default ten minutes. */
  operationDeadlineMs?: number;
  /** How often running work renews its claim. Default five minutes, well inside the stale window. */
  claimHeartbeatMs?: number;
}

export interface EnvironmentDto {
  id: string;
  digest: string;
  forkedFrom: string | null;
  createdAt: string;
}

const OPERATION_DEADLINE_MS = 10 * 60_000;
const READ_DEADLINE_MS = 60_000;
const MAX_EXEC_MS = 30 * 60_000;
const MAX_OUTPUT_BYTES = 4_000_000;
const MAX_FILE_BYTES = 16 * 1024 * 1024;

/** Runs `work` with a deadline of its own, on top of the caller's signal. */
async function withDeadline<T>(
  context: AdapterContext,
  ms: number,
  work: (context: AdapterContext) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(ms)]);
  if (signal.aborted)
    throw new EnvironmentRouteError(503, "The deadline passed before the call started.");
  // An adapter that does not watch the signal still cannot hold the route past its deadline.
  let onAbort: () => void = () => {};
  const deadline = new Promise<never>((_, reject) => {
    onAbort = () =>
      reject(new EnvironmentRouteError(503, "The sandbox provider did not answer in time."));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([work({ ...context, signal }), deadline]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/** A read that the provider failed transiently is tried again, a bounded number of times. */
async function readWithRetry<T>(
  context: AdapterContext,
  work: (context: AdapterContext) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withDeadline(context, READ_DEADLINE_MS, work);
    } catch (error) {
      const transient = error instanceof EnvironmentSandboxError && error.code === "unavailable";
      if (!transient || attempt >= 3 || context.signal.aborted) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
    }
  }
}

/**
 * Thrown when provider work that makes something outlives the route's
 * deadline. The work carries on and records what it made; the key stays
 * claimed, so a retry with it answers with that result and makes nothing.
 */
class StillRunning extends EnvironmentRouteError {
  constructor() {
    super(
      503,
      "The sandbox provider is still working on this. Retry with the same key for its result.",
    );
  }
}

/** The result a key keeps when its caller went away before the work finished. */
const CANCELLED = "__environmentsCancelled";
/** The result a key keeps when what it made would have passed the agent's limit. */
const OVER_CAPACITY = "__environmentsOverCapacity";

/** Maps an adapter's refusal to the route's status; anything else is the provider failing. */
function routeError(error: unknown): EnvironmentRouteError {
  if (error instanceof EnvironmentRouteError) return error;
  if (error instanceof EnvironmentSandboxError) {
    const status = (
      { not_found: 404, unsupported: 501, invalid: 400, too_large: 413, unavailable: 503 } as const
    )[error.code];
    return new EnvironmentRouteError(status, error.message.slice(0, 300));
  }
  return new EnvironmentRouteError(503, "The sandbox provider did not answer.");
}

export class EnvironmentService {
  private readonly ttlMs: number;
  private readonly maxLive: number;
  private readonly now: () => Date;
  private readonly newId: (kind: EnvironmentRow["kind"]) => string;
  private readonly deadlineMs: number;
  private readonly heartbeatMs: number;

  constructor(private readonly options: EnvironmentServiceOptions) {
    this.deadlineMs = options.operationDeadlineMs ?? OPERATION_DEADLINE_MS;
    this.heartbeatMs = options.claimHeartbeatMs ?? CLAIM_HEARTBEAT_MS;
    this.ttlMs = options.ttlMs ?? 60 * 60_000;
    this.maxLive = options.maxLive ?? 64;
    this.now = options.now ?? (() => new Date());
    this.newId =
      options.newId ?? ((kind) => `${kind === "environment" ? "cenv" : "csnap"}_${randomUUID()}`);
  }

  capabilities(): EnvironmentCapabilities & { secrets: boolean } {
    // Secrets reach a process in the exec request and are never stored or logged by this route.
    return { ...this.options.provider.describe().capabilities, secrets: true };
  }

  /** One keyed operation: a repeat answers with the first result; a failure frees the key. */
  private async keyed<T>(
    scope: EnvironmentScope,
    route: string,
    key: unknown,
    work: (claim: { key: string; token: string }) => Promise<T>,
  ): Promise<T> {
    if (typeof key !== "string" || !key || key.length > 512) invalid("idempotencyKey is required.");
    const claim = await this.options.store.begin(scope, route, key);
    if (claim.state === "done") {
      if ((claim.result as Record<string, unknown> | null)?.[CANCELLED])
        throw new EnvironmentRouteError(
          409,
          `environments/${route} with this key was cancelled, and what it made was released. Use a new key.`,
        );
      if ((claim.result as Record<string, unknown> | null)?.[OVER_CAPACITY])
        throw this.overCapacity(route);
      return claim.result as T;
    }
    if (claim.state === "pending")
      throw new EnvironmentRouteError(409, `environments/${route} with this key is still running.`);
    try {
      const result = await work({ key, token: claim.token });
      // Provisioning work has finished its own claim; for the rest this is the finish.
      await this.options.store.finish(scope, route, key, claim.token, result);
      return result;
    } catch (error) {
      // Work still running keeps its key: it records its own result when it finishes.
      if (!(error instanceof StillRunning))
        await this.options.store.abandon(scope, route, key, claim.token).catch(() => undefined);
      throw routeError(error);
    }
  }

  /**
   * Provider work that makes something. `record` saves what it made and
   * names the rows; `failed` gives back what was held for it.
   *
   * If the deadline passes or the caller goes away first, the work is not
   * abandoned: its claim is renewed while it runs, and when it finishes what
   * it made is recorded and the key is finished with the result, so nothing
   * is lost and a retry with the key makes nothing. If the caller went away,
   * before or while it was recorded, the rows are expired for the reaper and
   * the key answers that it was cancelled. If the claim was taken over (it
   * went stale, so a retry started again), the late result is not the key's:
   * its rows are expired for the reaper and the replacement's claim is left
   * alone.
   */
  private async provision<T, R>(
    scope: EnvironmentScope,
    route: string,
    claim: { key: string; token: string },
    context: AdapterContext,
    start: (context: AdapterContext) => Promise<T>,
    record: (
      made: T,
      release: boolean,
    ) => Promise<{ result: R; ids: string[]; overCapacity?: boolean }>,
    failed: () => Promise<void>,
    reservation?: string,
  ): Promise<R> {
    const { key, token } = claim;
    const store = this.options.store;
    const signal = AbortSignal.any([context.signal, AbortSignal.timeout(this.deadlineMs)]);
    if (signal.aborted) {
      await failed().catch(() => undefined);
      throw new EnvironmentRouteError(503, "The deadline passed before the call started.");
    }
    let gaveUp: { cancelled: boolean } | null = null;
    // The claim and the room it holds stay ours while the work runs.
    const heartbeat = setInterval(() => {
      store.renew(scope, route, key, token).catch(() => undefined);
      if (reservation)
        store.renewReservation(scope, reservation, this.holdUntil()).catch(() => undefined);
    }, this.heartbeatMs);
    heartbeat.unref?.();
    const settled = start({ ...context, signal })
      .then(
        async (made) => {
          let recorded: { result: R; ids: string[]; overCapacity?: boolean };
          try {
            recorded = await record(made, gaveUp?.cancelled ?? false);
          } catch (error) {
            await store.abandon(scope, route, key, token).catch(() => undefined);
            throw error;
          }
          // Read after recording: the caller may have gone away while the rows were written.
          const cancelled = (gaveUp as { cancelled: boolean } | null)?.cancelled ?? false;
          const ours = await store.finish(
            scope,
            route,
            key,
            token,
            cancelled
              ? { [CANCELLED]: true }
              : recorded.overCapacity
                ? { [OVER_CAPACITY]: true }
                : recorded.result,
          );
          if (cancelled || !ours) await store.expire(scope, recorded.ids, this.now());
          if (!ours)
            throw new EnvironmentRouteError(
              409,
              `environments/${route} with this key was started again; this attempt was released.`,
            );
          if (recorded.overCapacity) throw this.overCapacity(route);
          return recorded.result;
        },
        async (error: unknown) => {
          await failed().catch(() => undefined);
          await store.abandon(scope, route, key, token).catch(() => undefined);
          throw error;
        },
      )
      .finally(() => clearInterval(heartbeat));
    let onAbort: () => void = () => {};
    const deadline = new Promise<never>((_, reject) => {
      onAbort = () => {
        gaveUp = { cancelled: context.signal.aborted };
        reject(new StillRunning());
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      return await Promise.race([settled, deadline]);
    } catch (error) {
      if (error instanceof StillRunning)
        settled.catch(() =>
          getLogger().warn("environments.late_work_failed", { "environments.route": route }),
        );
      throw error;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  private async live(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: unknown) {
    if (typeof id !== "string" || !id) invalid(`${kind}Id is required.`);
    const row = await this.options.store.get(scope, kind, id);
    if (!row || row.reapedAt || row.expiresAt <= this.now())
      throw new EnvironmentRouteError(404, `No such ${kind}.`);
    return row;
  }

  /** The scope's row, live or expired: its owner may still release it. */
  private async owned(scope: EnvironmentScope, kind: EnvironmentRow["kind"], id: unknown) {
    if (typeof id !== "string" || !id) invalid(`${kind}Id is required.`);
    const row = await this.options.store.get(scope, kind, id);
    if (!row) throw new EnvironmentRouteError(404, `No such ${kind}.`);
    return row;
  }

  private dto(row: EnvironmentRow): EnvironmentDto {
    return {
      id: row.id,
      digest: row.digest,
      forkedFrom: row.kind === "environment" ? row.parentId : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** When a hold taken or renewed now lapses: past the deadline and the next heartbeat. */
  private holdUntil() {
    return new Date(this.now().getTime() + Math.max(this.deadlineMs, this.heartbeatMs) + 60_000);
  }

  private overCapacity(route: string) {
    return new EnvironmentRouteError(
      409,
      `environments/${route} would pass this agent's limit of ${this.maxLive} environments; what it made was released.`,
    );
  }

  /** Holds room for `count` more environments, or refuses: the store decides atomically. */
  private async reserve(scope: EnvironmentScope, count: number) {
    const reservation = await this.options.store.reserve(
      scope,
      count,
      this.maxLive,
      this.now(),
      this.holdUntil(),
    );
    if (!reservation)
      throw new EnvironmentRouteError(
        409,
        `This agent may hold ${this.maxLive} environments at once, and has no room for ${count} more.`,
      );
    return reservation;
  }

  async create(
    scope: EnvironmentScope,
    input: { spec: unknown; idempotencyKey: unknown },
    context: AdapterContext,
  ) {
    const spec = readEnvironmentSpec(input.spec);
    const capabilities = this.options.provider.describe().capabilities;
    if (!spec.image.digest)
      invalid("A cloud environment pins its image by digest, so it can be built again.");
    if (spec.fixture)
      throw new EnvironmentRouteError(501, "Cadre's environments do not take a fixture yet.");
    if (spec.network === "none" && !capabilities.networkIsolation)
      throw new EnvironmentRouteError(501, "This sandbox provider cannot run without the network.");
    const digest = environmentDigest(spec);
    const environment = await this.keyed(scope, "create", input.idempotencyKey, async (claim) => {
      const reservation = await this.reserve(scope, 1);
      return this.provision(
        scope,
        "create",
        claim,
        context,
        (c) =>
          this.options.provider.create(
            {
              image: { ref: spec.image.ref, digest: spec.image.digest as string },
              repository: spec.repository,
              network: spec.network,
              ttlMs: this.ttlMs,
            },
            c,
          ),
        async (providerRef, release) => {
          const now = this.now();
          const row: EnvironmentRow = {
            id: this.newId("environment"),
            kind: "environment",
            providerRef,
            digest,
            network: spec.network,
            parentId: null,
            keeps: null,
            expiresAt: release ? now : new Date(now.getTime() + this.ttlMs),
            createdAt: now,
            reapedAt: null,
          };
          const fits = await this.saveOrRelease(scope, [row], reservation);
          await this.options.store.appendLog(
            scope,
            row.id,
            `created ${digest} at ${spec.repository.commit}`,
          );
          return { result: this.dto(row), ids: [row.id], overCapacity: !fits };
        },
        () => this.options.store.release(scope, reservation),
        reservation,
      );
    });
    return { environment };
  }

  async snapshot(
    scope: EnvironmentScope,
    input: { environmentId: unknown; idempotencyKey: unknown },
    context: AdapterContext,
  ) {
    if (this.options.provider.describe().capabilities.snapshot === "none")
      throw new EnvironmentRouteError(501, "This sandbox provider cannot snapshot an environment.");
    // A replay answers even after the source is gone: the snapshot it took is the answer.
    const snapshot = await this.keyed(scope, "snapshot", input.idempotencyKey, async (claim) => {
      const source = await this.live(scope, "environment", input.environmentId);
      return this.provision(
        scope,
        "snapshot",
        claim,
        context,
        (c) => this.options.provider.snapshot(source.providerRef, c),
        async (taken, release) => {
          const now = this.now();
          const row: EnvironmentRow = {
            id: this.newId("snapshot"),
            kind: "snapshot",
            providerRef: taken.providerRef,
            digest: source.digest,
            network: source.network,
            parentId: source.id,
            keeps: taken.keeps,
            expiresAt: release ? now : new Date(now.getTime() + this.ttlMs),
            createdAt: now,
            reapedAt: null,
          };
          try {
            await this.options.store.insert(scope, [row]);
          } catch (error) {
            await this.options.provider
              .deleteSnapshot(row.providerRef, this.cleanupContext(context))
              .catch(() => undefined);
            throw error;
          }
          await this.options.store.appendLog(scope, source.id, `snapshot ${row.id}`);
          return {
            result: { id: row.id, keeps: taken.keeps, createdAt: now.toISOString() },
            ids: [row.id],
          };
        },
        async () => {},
      );
    });
    return { snapshot };
  }

  async fork(
    scope: EnvironmentScope,
    input: { snapshotId: unknown; count: unknown; idempotencyKey: unknown },
    context: AdapterContext,
  ) {
    const capabilities = this.options.provider.describe().capabilities;
    if (!capabilities.fork.supported)
      throw new EnvironmentRouteError(501, "This sandbox provider cannot fork an environment.");
    const count = input.count;
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      count > capabilities.fork.maxChildren
    )
      invalid(`Fork 1 to ${capabilities.fork.maxChildren} children.`);
    // A replay answers even after the snapshot is gone: the children it made are the answer.
    const environments = await this.keyed(scope, "fork", input.idempotencyKey, async (claim) => {
      const snapshot = await this.live(scope, "snapshot", input.snapshotId);
      const reservation = await this.reserve(scope, count);
      return this.provision(
        scope,
        "fork",
        claim,
        context,
        (c) =>
          this.options.provider.fork(
            snapshot.providerRef,
            { count, network: snapshot.network, ttlMs: this.ttlMs },
            c,
          ),
        async (refs, release) => {
          const now = this.now();
          const rows = refs.map(
            (providerRef): EnvironmentRow => ({
              id: this.newId("environment"),
              kind: "environment",
              providerRef,
              digest: snapshot.digest,
              network: snapshot.network,
              parentId: snapshot.id,
              keeps: null,
              expiresAt: release ? now : new Date(now.getTime() + this.ttlMs),
              createdAt: now,
              reapedAt: null,
            }),
          );
          const fits = await this.saveOrRelease(scope, rows, reservation);
          for (const row of rows)
            await this.options.store.appendLog(scope, row.id, `forked from ${snapshot.id}`);
          return {
            result: rows.map((row) => this.dto(row)),
            ids: rows.map((row) => row.id),
            overCapacity: !fits,
          };
        },
        () => this.options.store.release(scope, reservation),
        reservation,
      );
    });
    return { environments };
  }

  async deleteSnapshot(
    scope: EnvironmentScope,
    input: { snapshotId: unknown; idempotencyKey: unknown },
    context: AdapterContext,
  ) {
    await this.keyed(scope, "deleteSnapshot", input.idempotencyKey, async () => {
      // An expired snapshot is still its owner's to delete; one the reaper released is already gone.
      const snapshot = await this.owned(scope, "snapshot", input.snapshotId);
      if (!snapshot.reapedAt)
        await withDeadline(context, OPERATION_DEADLINE_MS, (c) =>
          this.options.provider.deleteSnapshot(snapshot.providerRef, c),
        );
      await this.options.store.remove(scope, "snapshot", snapshot.id);
      return true;
    });
    return { ok: true as const };
  }

  async destroy(
    scope: EnvironmentScope,
    input: { environmentId: unknown; idempotencyKey: unknown },
    context: AdapterContext,
  ) {
    await this.keyed(scope, "destroy", input.idempotencyKey, async () => {
      const environment = await this.owned(scope, "environment", input.environmentId);
      if (!environment.reapedAt)
        await withDeadline(context, OPERATION_DEADLINE_MS, (c) =>
          this.options.provider.destroy(environment.providerRef, c),
        );
      await this.options.store.remove(scope, "environment", environment.id);
      return true;
    });
    return { ok: true as const };
  }

  async exec(
    scope: EnvironmentScope,
    input: {
      environmentId: unknown;
      argv: unknown;
      cwd?: unknown;
      env?: unknown;
      timeoutMs: unknown;
      stdin?: unknown;
    },
    context: AdapterContext,
  ) {
    const environment = await this.live(scope, "environment", input.environmentId);
    const argv = input.argv;
    if (
      !Array.isArray(argv) ||
      !argv.length ||
      argv.length > 4096 ||
      !argv.every((a) => typeof a === "string" && !a.includes("\0"))
    )
      invalid("argv is a list of strings.");
    const timeoutMs = input.timeoutMs;
    if (
      typeof timeoutMs !== "number" ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > MAX_EXEC_MS
    )
      invalid(`timeoutMs is 1 to ${MAX_EXEC_MS}.`);
    if (input.stdin !== undefined && input.stdin !== null && typeof input.stdin !== "string")
      invalid("stdin is a string.");
    const cwd = environmentPath(input.cwd ?? "");
    const env = environmentVariables(input.env);
    try {
      const result = await withDeadline(context, timeoutMs + 30_000, (c) =>
        this.options.provider.exec(
          environment.providerRef,
          {
            argv: argv as string[],
            cwd,
            env,
            ...(typeof input.stdin === "string" ? { stdin: input.stdin } : {}),
            timeoutMs,
            maxOutputBytes: MAX_OUTPUT_BYTES,
          },
          c,
        ),
      );
      // The program's name only: arguments and variables may carry what the caller would not log.
      await this.options.store.appendLog(
        scope,
        environment.id,
        `exec ${String(argv[0]).slice(0, 80)} exited ${result.code}`,
      );
      return {
        events: [
          ...result.output,
          {
            type: "exit" as const,
            code: result.code,
            durationMs: result.durationMs,
            timedOut: result.timedOut,
          },
        ],
      };
    } catch (error) {
      throw routeError(error);
    }
  }

  async files(
    scope: EnvironmentScope,
    input: { environmentId: unknown; path?: unknown },
    context: AdapterContext,
  ) {
    const environment = await this.live(scope, "environment", input.environmentId);
    const path = environmentPath(input.path ?? "");
    try {
      const files: EnvironmentFileEntry[] = await readWithRetry(context, (c) =>
        this.options.provider.listFiles(environment.providerRef, path, c),
      );
      return { files: [...files].sort((a, b) => a.path.localeCompare(b.path)) };
    } catch (error) {
      throw routeError(error);
    }
  }

  async readFile(
    scope: EnvironmentScope,
    input: { environmentId: unknown; path: unknown; maxBytes?: unknown },
    context: AdapterContext,
  ) {
    const environment = await this.live(scope, "environment", input.environmentId);
    const path = environmentPath(input.path);
    if (!path) invalid("A file needs a name.");
    const asked = input.maxBytes;
    if (
      asked !== undefined &&
      asked !== null &&
      (typeof asked !== "number" || !Number.isSafeInteger(asked) || asked < 0)
    )
      invalid("maxBytes is a whole number.");
    const maxBytes = Math.min(typeof asked === "number" ? asked : MAX_FILE_BYTES, MAX_FILE_BYTES);
    try {
      const bytes = await readWithRetry(context, (c) =>
        this.options.provider.readFile(environment.providerRef, path, c, { maxBytes }),
      );
      return { contentBase64: Buffer.from(bytes).toString("base64") };
    } catch (error) {
      throw routeError(error);
    }
  }

  async writeFile(
    scope: EnvironmentScope,
    input: { environmentId: unknown; path: unknown; contentBase64: unknown },
    context: AdapterContext,
  ) {
    const environment = await this.live(scope, "environment", input.environmentId);
    const path = environmentPath(input.path);
    if (!path) invalid("A file needs a name.");
    if (
      typeof input.contentBase64 !== "string" ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(input.contentBase64)
    )
      invalid("contentBase64 is base64.");
    const content = Buffer.from(input.contentBase64, "base64");
    if (content.byteLength > MAX_FILE_BYTES)
      throw new EnvironmentRouteError(413, "The file is too large.");
    try {
      await withDeadline(context, READ_DEADLINE_MS, (c) =>
        this.options.provider.writeFile(environment.providerRef, path, new Uint8Array(content), c),
      );
      return { ok: true as const };
    } catch (error) {
      throw routeError(error);
    }
  }

  async logs(scope: EnvironmentScope, input: { environmentId: unknown }) {
    const environment = await this.live(scope, "environment", input.environmentId);
    return { lines: await this.options.store.logs(scope, environment.id) };
  }

  /** A context for cleaning up after work the caller may have given up on: its own deadline. */
  private cleanupContext(context: AdapterContext): AdapterContext {
    return { ...context, signal: AbortSignal.timeout(OPERATION_DEADLINE_MS) };
  }

  /** Rows that cannot be saved must not leave sandboxes nobody can name, or hold room. */
  private async saveOrRelease(
    scope: EnvironmentScope,
    rows: EnvironmentRow[],
    reservation: string,
  ) {
    try {
      return await this.options.store.insert(scope, rows, reservation, {
        max: this.maxLive,
        now: this.now(),
      });
    } catch (error) {
      const context = this.cleanupContext({
        operationId: "environments-cleanup",
        traceId: "environments-cleanup",
        spaceId: scope.spaceId,
        userId: "",
        signal: AbortSignal.timeout(OPERATION_DEADLINE_MS),
      });
      for (const row of rows)
        await this.options.provider.destroy(row.providerRef, context).catch(() => undefined);
      await this.options.store.release(scope, reservation).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Releases, at the provider, up to `limit` environments and snapshots that
   * expired, then marks them reaped. A failure leaves the row for a later
   * pass. Logs ids only.
   */
  async reap(context: AdapterContext, limit = 50): Promise<{ reaped: number; failed: number }> {
    const now = this.now();
    const rows = await this.options.store.claimExpired(
      now,
      limit,
      new Date(now.getTime() + OPERATION_DEADLINE_MS),
    );
    let reaped = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await withDeadline(context, OPERATION_DEADLINE_MS, (c) =>
          row.kind === "snapshot"
            ? this.options.provider.deleteSnapshot(row.providerRef, c)
            : this.options.provider.destroy(row.providerRef, c),
        );
        await this.options.store.markReaped(row.id, this.now());
        reaped++;
      } catch {
        failed++;
        getLogger().warn("environments.reap_failed", { "environment.id": row.id });
      }
    }
    if (reaped) getLogger().info("environments.reaped", { count: reaped });
    return { reaped, failed };
  }
}

/** Reaps expired environments on an interval, one pass at a time. */
export function startEnvironmentReaper(
  service: EnvironmentService,
  options: { intervalMs?: number; limit?: number } = {},
) {
  let running: Promise<unknown> | undefined;
  const pass = () => {
    if (running) return;
    const context: AdapterContext = {
      operationId: "environments-reaper",
      traceId: "environments-reaper",
      spaceId: "",
      userId: "",
      signal: AbortSignal.timeout(OPERATION_DEADLINE_MS * 2),
    };
    running = service
      .reap(context, options.limit)
      .catch(() => getLogger().warn("environments.reap_pass_failed"))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = setInterval(pass, options.intervalMs ?? 60_000);
  timer.unref?.();
  return {
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
