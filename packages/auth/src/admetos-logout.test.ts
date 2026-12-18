import type { PrismaClient } from "@cadre/db";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { admetosSubject } from "./admetos.js";
import {
  ADMETOS_BACKCHANNEL_LOGOUT_PATH,
  admetosOrgId,
  admetosOrgMembershipVersion,
  admetosOrgRole,
  verifyAdmetosLogoutToken,
} from "./admetos-logout.js";
import { createAuth } from "./index.js";

const config = {
  issuer: "https://accounts.example",
  clientId: "cadre",
  clientSecret: "test-secret",
};
const baseURL = "https://cadre.example";
const webOrigin = "https://app.cadre.example";
const EVENT = "http://schemas.openid.net/event/backchannel-logout";

let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
let jwks: { keys: unknown[] };
let endSession = true;

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  privateKey = pair.privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "ES256", use: "sig" }] };
});

afterEach(() => {
  vi.unstubAllGlobals();
  endSession = true;
});

let tokenClaims: JWTPayload = {};

/** A fake issuer: discovery, keys, and a token and userinfo endpoint for one sign-in. */
function issuerFetch() {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === `${config.issuer}/.well-known/openid-configuration`)
      return Response.json({
        issuer: config.issuer,
        authorization_endpoint: `${config.issuer}/oauth2/authorize`,
        token_endpoint: `${config.issuer}/oauth2/token`,
        userinfo_endpoint: `${config.issuer}/oauth2/userinfo`,
        jwks_uri: `${config.issuer}/.well-known/jwks.json`,
        id_token_signing_alg_values_supported: ["ES256"],
        ...(endSession ? { end_session_endpoint: `${config.issuer}/oauth2/logout` } : {}),
      });
    if (url === `${config.issuer}/.well-known/jwks.json`) return Response.json(jwks);
    if (url === `${config.issuer}/oauth2/token`)
      return Response.json({
        access_token: "access",
        token_type: "Bearer",
        expires_in: 900,
        id_token: await new SignJWT({
          email: "ada@example.com",
          email_verified: true,
          ...tokenClaims,
        })
          .setProtectedHeader({ alg: "ES256", typ: "JWT", kid: "k1" })
          .setIssuer(config.issuer)
          .setAudience(config.clientId)
          .setSubject("usr_one")
          .setIssuedAt()
          .setExpirationTime("10m")
          .sign(privateKey),
      });
    if (url === `${config.issuer}/oauth2/userinfo`)
      return Response.json({
        sub: "usr_one",
        name: "Ada",
        email: "ada@example.com",
        email_verified: true,
      });
    return new Response("not found", { status: 404 });
  });
}

function logoutToken(
  claims: JWTPayload = {},
  { typ = "logout+jwt", iat = Math.floor(Date.now() / 1000) } = {},
) {
  return new SignJWT({
    iss: config.issuer,
    aud: config.clientId,
    iat,
    jti: crypto.randomUUID(),
    sub: "usr_one",
    sid: "sid_one",
    events: { [EVENT]: {} },
    ...claims,
  })
    .setProtectedHeader({ alg: "ES256", typ, kid: "k1" })
    .sign(privateKey);
}

/* An in-memory stand-in for the Prisma models these paths touch. */
type Row = Record<string, unknown>;
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "AND") return (condition as Row[]).every((c) => matches(row, c));
    if (key === "OR") return (condition as Row[]).some((c) => matches(row, c));
    if (key === "NOT") return !matches(row, condition as Row);
    const value = row[key];
    if (condition && typeof condition === "object" && !(condition instanceof Date)) {
      const c = condition as Row;
      if ("in" in c) return (c.in as unknown[]).includes(value);
      if ("lt" in c) return (value as Date) < (c.lt as Date);
      if ("equals" in c) return value === c.equals;
      return true;
    }
    return value === condition;
  });
}
function table(rows: Row[], key = "id") {
  const pick = (row: Row | undefined) => (row ? { ...row } : null);
  return {
    rows,
    findFirst: async ({ where }: { where?: Row } = {}) => pick(rows.find((r) => matches(r, where))),
    findUnique: async ({ where }: { where: Row }) => pick(rows.find((r) => matches(r, where))),
    findMany: async ({ where }: { where?: Row } = {}) =>
      rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    create: async ({ data }: { data: Row }) => {
      rows.push({ ...data });
      return { ...data };
    },
    createMany: async ({ data }: { data: Row[] }) => {
      let count = 0;
      for (const row of data) {
        if (rows.some((r) => r[key] === row[key])) continue;
        rows.push({ ...row });
        count += 1;
      }
      return { count };
    },
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((r) => matches(r, where));
      if (!row) throw new Error("not found");
      Object.assign(row, data);
      return { ...row };
    },
    delete: async ({ where }: { where: Row }) => {
      const index = rows.findIndex((r) => matches(r, where));
      if (index < 0) throw Object.assign(new Error("not found"), { code: "P2025" });
      return rows.splice(index, 1)[0];
    },
    deleteMany: async ({ where }: { where?: Row } = {}) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (matches(rows[i]!, where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
  };
}

const later = new Date(Date.now() + 86_400_000);
type MarkKey = { issuer: string; orgId: string; accountId: string };
const markKey = (k: MarkKey) => `${k.issuer} ${k.orgId} ${k.accountId}`;

function fixture() {
  const now = new Date();
  const user = (id: string) => ({
    id,
    name: id,
    email: `${id}@example.com`,
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
    suspendedAt: null,
  });
  const session = (id: string, userId: string, admetosSid: string | null) => ({
    id,
    token: `token-${id}`,
    userId,
    admetosSid,
    expiresAt: later,
    createdAt: now,
    updatedAt: now,
  });
  const db = {
    user: table([user("ada"), user("bob")]),
    account: table([
      {
        id: "acct-ada",
        userId: "ada",
        providerId: "admetos",
        accountId: admetosSubject(config, "usr_one"),
        idToken: "header.payload.signature",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "acct-bob",
        userId: "bob",
        providerId: "admetos",
        accountId: admetosSubject(config, "usr_two"),
        createdAt: now,
        updatedAt: now,
      },
    ]),
    session: table([
      session("ada-laptop", "ada", "sid_one"),
      session("ada-phone", "ada", "sid_other"),
      session("ada-local", "ada", null),
      session("bob-laptop", "bob", "sid_bob"),
    ]),
    admetosLogoutToken: table([], "jti"),
    verification: table([]),
    organization: {
      linked: [] as unknown[],
      updateMany: async (args: unknown) => {
        db.organization.linked.push(args);
        return { count: 1 };
      },
    },
    // admetos_membership_marks, keyed "issuer orgId accountId".
    marks: new Map<string, bigint>(),
    admetosMembershipMark: {
      findUnique: async ({ where }: { where: { issuer_orgId_accountId: MarkKey } }) => {
        const version = db.marks.get(markKey(where.issuer_orgId_accountId));
        return version === undefined ? null : { version };
      },
      upsert: async (args: {
        where: { issuer_orgId_accountId: MarkKey };
        update: { version: bigint };
      }) => {
        db.marks.set(markKey(args.where.issuer_orgId_accountId), args.update.version);
      },
    },
    admetosErasedAccount: { findUnique: async () => null },
    // admetos_retired_signing_keys, keyed "issuer kid".
    retiredKeys: new Set<string>(),
    admetosRetiredSigningKey: {
      findUnique: async ({ where }: { where: { issuer_kid: { issuer: string; kid: string } } }) =>
        db.retiredKeys.has(`${where.issuer_kid.issuer} ${where.issuer_kid.kid}`)
          ? { kid: where.issuer_kid.kid }
          : null,
    },
    // admetos_org_ends, keyed "issuer orgId".
    orgEnds: new Map<string, Date>(),
    admetosOrgEnd: {
      findUnique: async ({
        where,
      }: {
        where: { issuer_orgId: { issuer: string; orgId: string } };
      }) => {
        const endedAt = db.orgEnds.get(`${where.issuer_orgId.issuer} ${where.issuer_orgId.orgId}`);
        return endedAt ? { endedAt } : null;
      },
    },
    // The advisory lock; one test runs at a time.
    $queryRaw: async () => [],
  };
  const prisma = { ...db, $transaction: async (fn: (tx: unknown) => unknown) => fn(db) };
  const auth = createAuth(prisma as unknown as PrismaClient, {
    admetosOAuth: config,
    secret: "a".repeat(32),
    baseURL,
    webOrigin,
    signupsEnabled: undefined,
    signupAllowlist: undefined,
  });
  const post = (body: string) =>
    auth.handler(
      new Request(`${baseURL}${ADMETOS_BACKCHANNEL_LOGOUT_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      }),
    );
  const sessions = () => db.session.rows.map((r) => r.id).sort();
  return { db, auth, post, sessions };
}

describe("Admetos back-channel logout", () => {
  it("ends only the sessions the Admetos session opened", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { post, sessions } = fixture();
    const response = await post(`logout_token=${await logoutToken()}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(sessions()).toEqual(["ada-local", "ada-phone", "bob-laptop"]);
  });

  it("ends every session of the linked user when the token names no sid", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { post, sessions } = fixture();
    const response = await post(`logout_token=${await logoutToken({ sid: undefined })}`);
    expect(response.status).toBe(200);
    expect(sessions()).toEqual(["bob-laptop"]);
  });

  it("answers a valid token for an unknown subject without ending anything", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { post, sessions } = fixture();
    const token = await logoutToken({ sub: "usr_unknown", sid: "sid_bob" });
    expect((await post(`logout_token=${token}`)).status).toBe(200);
    expect(sessions()).toHaveLength(4);
  });

  it("refuses a replayed token, recorded durably", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { db, post } = fixture();
    const token = await logoutToken({ sid: undefined, sub: "usr_two" });
    expect((await post(`logout_token=${token}`)).status).toBe(200);
    expect(db.admetosLogoutToken.rows).toHaveLength(1);
    expect((await post(`logout_token=${token}`)).status).toBe(400);
  });

  it.each([
    ["a wrong typ", () => logoutToken({}, { typ: "JWT" })],
    ["another audience", () => logoutToken({ aud: "someone-else" })],
    ["another issuer", () => logoutToken({ iss: "https://other.example" })],
    ["a nonce", () => logoutToken({ nonce: "n" })],
    ["a stale iat", () => logoutToken({}, { iat: Math.floor(Date.now() / 1000) - 6 * 60 })],
    ["no events claim", () => logoutToken({ events: undefined })],
    ["another event", () => logoutToken({ events: { "https://example/other": {} } })],
    ["no sid or sub", () => logoutToken({ sid: undefined, sub: undefined })],
  ])("refuses a token with %s", async (_, make) => {
    vi.stubGlobal("fetch", issuerFetch());
    const { post, sessions } = fixture();
    const response = await post(`logout_token=${await make()}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(sessions()).toHaveLength(4);
  });

  it("refuses a token signed by a key the issuer does not publish, and anything but ES256", async () => {
    const other = await generateKeyPair("ES256");
    const forged = await new SignJWT({
      iss: config.issuer,
      aud: config.clientId,
      iat: Math.floor(Date.now() / 1000),
      jti: "j",
      sid: "sid_one",
      events: { [EVENT]: {} },
    })
      .setProtectedHeader({ alg: "ES256", typ: "logout+jwt", kid: "k1" })
      .sign(other.privateKey);
    await expect(verifyAdmetosLogoutToken(config, forged, issuerFetch())).rejects.toThrow();
    const hs = await new SignJWT({ iss: config.issuer, aud: config.clientId, sid: "s" })
      .setProtectedHeader({ alg: "HS256", typ: "logout+jwt" })
      .setIssuedAt()
      .sign(new Uint8Array(32));
    await expect(verifyAdmetosLogoutToken(config, hs, issuerFetch())).rejects.toThrow();
  });

  it("refuses a token signed by a key Accounts retired, or naming no key", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { db, post, sessions } = fixture();
    const kidless = await new SignJWT({
      iss: config.issuer,
      aud: config.clientId,
      iat: Math.floor(Date.now() / 1000),
      jti: crypto.randomUUID(),
      sub: "usr_one",
      events: { [EVENT]: {} },
    })
      .setProtectedHeader({ alg: "ES256", typ: "logout+jwt" })
      .sign(privateKey);
    expect((await post(`logout_token=${kidless}`)).status).toBe(400);
    db.retiredKeys.add(`${config.issuer} k1`);
    expect((await post(`logout_token=${await logoutToken({ sid: undefined })}`)).status).toBe(400);
    expect(sessions()).toHaveLength(4);
  });

  it("refuses a request without a logout token", async () => {
    const { post } = fixture();
    expect((await post("")).status).toBe(400);
  });
});

describe("Admetos sessions", () => {
  it("records the Admetos sid when an Admetos sign-in opens a session", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, db } = fixture();
    const start = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { origin: webOrigin, "content-type": "application/json" },
        body: JSON.stringify({ provider: "admetos", callbackURL: `${webOrigin}/app` }),
      }),
    );
    expect(start.status).toBe(200);
    const authorize = new URL(((await start.json()) as { url: string }).url);
    tokenClaims = {
      nonce: authorize.searchParams.get("nonce"),
      sid: "sid_new",
      org: { id: "org_signin01", slug: "acme", name: "Acme", role: "member" },
    };
    const cookie = start.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const callback = new URL(`${baseURL}/api/auth/oauth2/callback/admetos`);
    callback.searchParams.set("code", "code");
    callback.searchParams.set("state", authorize.searchParams.get("state")!);
    callback.searchParams.set("iss", config.issuer);
    const done = await auth.handler(new Request(callback, { headers: { cookie } }));
    expect(done.headers.get("location")).toBe(`${webOrigin}/app`);
    const opened = db.session.rows.filter((r) => r.admetosSid === "sid_new");
    expect(opened).toHaveLength(1);
    expect(opened[0]!.userId).toBe("ada");
    // The account's personal organization is linked to the org this sign-in chose.
    expect(db.organization.linked).toEqual([
      {
        where: { slug: "user-ada", members: { some: { userId: "ada", role: "owner" } } },
        data: {
          admetosIssuer: config.issuer,
          admetosOrgId: "org_signin01",
          admetosOrgRole: "member",
        },
      },
    ]);
  });

  it("refuses a sign-in whose token predates the workspace's end, and links nothing", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, db } = fixture();
    const signIn = async (sid: string) => {
      const start = await auth.handler(
        new Request(`${baseURL}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { origin: webOrigin, "content-type": "application/json" },
          body: JSON.stringify({ provider: "admetos", callbackURL: `${webOrigin}/app` }),
        }),
      );
      const authorize = new URL(((await start.json()) as { url: string }).url);
      tokenClaims = {
        nonce: authorize.searchParams.get("nonce"),
        sid,
        org: { id: "org_signin01", slug: "acme", name: "Acme", role: "member" },
      };
      const cookie = start.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const callback = new URL(`${baseURL}/api/auth/oauth2/callback/admetos`);
      callback.searchParams.set("code", "code");
      callback.searchParams.set("state", authorize.searchParams.get("state")!);
      callback.searchParams.set("iss", config.issuer);
      await auth.handler(new Request(callback, { headers: { cookie } }));
      return db.session.rows.some((r) => r.admetosSid === sid);
    };
    const key = `${config.issuer} org_signin01`;
    // The workspace ended after this sign-in's token was issued.
    db.orgEnds.set(key, new Date(Date.now() + 60_000));
    expect(await signIn("sid_before_end")).toBe(false);
    expect(db.organization.linked).toEqual([]);
    // Installed again: a token issued after the end links as usual.
    db.orgEnds.set(key, new Date(Date.now() - 60_000));
    expect(await signIn("sid_after_end")).toBe(true);
    expect(db.organization.linked).toHaveLength(1);
  });

  it("refuses a sign-in whose token predates the newest membership change, and links nothing", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, db } = fixture();
    const signIn = async (org: Record<string, unknown>, sid: string) => {
      const start = await auth.handler(
        new Request(`${baseURL}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { origin: webOrigin, "content-type": "application/json" },
          body: JSON.stringify({ provider: "admetos", callbackURL: `${webOrigin}/app` }),
        }),
      );
      const authorize = new URL(((await start.json()) as { url: string }).url);
      tokenClaims = { nonce: authorize.searchParams.get("nonce"), sid, org };
      const cookie = start.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const callback = new URL(`${baseURL}/api/auth/oauth2/callback/admetos`);
      callback.searchParams.set("code", "code");
      callback.searchParams.set("state", authorize.searchParams.get("state")!);
      callback.searchParams.set("iss", config.issuer);
      await auth.handler(new Request(callback, { headers: { cookie } }));
      return db.session.rows.some((r) => r.admetosSid === sid);
    };
    const org = { id: "org_signin01", slug: "acme", name: "Acme", role: "member" };
    const ada = {
      issuer: config.issuer,
      orgId: "org_signin01",
      accountId: admetosSubject(config, "usr_one"),
    };
    // Accounts removed Ada at version 5 and Cadre applied it.
    db.marks.set(markKey(ada), 5n);
    expect(await signIn({ ...org, membershipVersion: 4 }, "sid_v4")).toBe(false);
    expect(await signIn(org, "sid_unstamped")).toBe(false);
    expect(db.organization.linked).toEqual([]);
    expect(db.marks.get(markKey(ada))).toBe(5n);
    // Added back at version 6: the sign-in links and the mark moves.
    expect(await signIn({ ...org, membershipVersion: 6 }, "sid_v6")).toBe(true);
    expect(db.organization.linked).toHaveLength(1);
    expect(db.marks.get(markKey(ada))).toBe(6n);
  });

  it("refuses a sign-in whose ID token a retired key signed, and links nothing", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, db } = fixture();
    db.retiredKeys.add(`${config.issuer} k1`);
    const start = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { origin: webOrigin, "content-type": "application/json" },
        body: JSON.stringify({ provider: "admetos", callbackURL: `${webOrigin}/app` }),
      }),
    );
    const authorize = new URL(((await start.json()) as { url: string }).url);
    tokenClaims = {
      nonce: authorize.searchParams.get("nonce"),
      sid: "sid_retired",
      org: { id: "org_signin01", slug: "acme", name: "Acme", role: "member" },
    };
    const cookie = start.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const callback = new URL(`${baseURL}/api/auth/oauth2/callback/admetos`);
    callback.searchParams.set("code", "code");
    callback.searchParams.set("state", authorize.searchParams.get("state")!);
    callback.searchParams.set("iss", config.issuer);
    await auth.handler(new Request(callback, { headers: { cookie } }));
    expect(db.session.rows.some((r) => r.admetosSid === "sid_retired")).toBe(false);
    expect(db.organization.linked).toEqual([]);
  });

  it("erases the tokens a sign-in stored after the person was erased, then refuses it", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, db } = fixture();
    // Accounts erased Ada: her copy is suspended and its link emptied.
    const ada = db.user.rows.find((r) => r.id === "ada")!;
    ada.suspendedAt = new Date();
    Object.assign(db.account.rows.find((r) => r.id === "acct-ada")!, { idToken: null });
    const erasedAccounts = new Set([admetosSubject(config, "usr_one")]);
    const tx = db as unknown as Record<string, unknown>;
    tx.admetosErasedAccount = {
      findUnique: async ({ where }: { where: { providerId_accountId: { accountId: string } } }) =>
        erasedAccounts.has(where.providerId_accountId.accountId) ? { erasedAt: new Date() } : null,
    };
    tx.invitation = table([]);
    // Ada has no runs; erasure still asks to cancel them.
    const noRuns = {
      updateMany: async () => ({ count: 0 }),
      deleteMany: async () => ({ count: 0 }),
    };
    for (const model of ["task", "attempt", "steeringMessage", "run"]) tx[model] = noRuns;
    const accounts = db.account as unknown as Record<string, unknown>;
    const findFirst = db.account.findFirst;
    accounts.findFirst = async (args: { where?: Row }) => {
      const row = await findFirst(args);
      const user = row && db.user.rows.find((u) => u.id === row.userId);
      return row && user ? { ...row, user: { email: user.email } } : row;
    };
    accounts.updateMany = async ({ where, data }: { where: Row; data: Row }) => {
      const rows = db.account.rows.filter((r) => matches(r, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    };
    (db.user as unknown as Record<string, unknown>).findUniqueOrThrow = db.user.findUnique;

    const start = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { origin: webOrigin, "content-type": "application/json" },
        body: JSON.stringify({ provider: "admetos", callbackURL: `${webOrigin}/app` }),
      }),
    );
    const authorize = new URL(((await start.json()) as { url: string }).url);
    tokenClaims = { nonce: authorize.searchParams.get("nonce"), sid: "sid_late" };
    const cookie = start.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const callback = new URL(`${baseURL}/api/auth/oauth2/callback/admetos`);
    callback.searchParams.set("code", "code");
    callback.searchParams.set("state", authorize.searchParams.get("state")!);
    callback.searchParams.set("iss", config.issuer);
    await auth.handler(new Request(callback, { headers: { cookie } }));

    expect(db.session.rows.some((r) => r.admetosSid === "sid_late")).toBe(false);
    expect(db.session.rows.some((r) => r.userId === "ada")).toBe(false);
    const link = db.account.rows.find((r) => r.id === "acct-ada")!;
    expect({
      idToken: link.idToken ?? null,
      accessToken: link.accessToken ?? null,
      refreshToken: link.refreshToken ?? null,
    }).toEqual({ idToken: null, accessToken: null, refreshToken: null });
    expect(db.user.rows.find((r) => r.id === "ada")).toMatchObject({ name: "Former member" });
  });

  it("reads the org of a verified ID token, and nothing from a malformed one", () => {
    const token = (claims: object) =>
      `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
    expect(admetosOrgId(token({ org: { id: "org_signin01" } }))).toBe("org_signin01");
    expect(admetosOrgId(token({ org: "org_signin01" }))).toBeNull();
    expect(admetosOrgId(token({}))).toBeNull();
    expect(admetosOrgId("not-a-jwt")).toBeNull();
    expect(admetosOrgId(null)).toBeNull();
    expect(admetosOrgRole(token({ org: { id: "org_signin01", role: "owner" } }))).toBe("owner");
    expect(admetosOrgRole(token({ org: { id: "org_signin01", role: "agent" } }))).toBeNull();
    expect(admetosOrgRole(token({}))).toBeNull();
    expect(admetosOrgMembershipVersion(token({ org: { id: "o", membershipVersion: 3 } }))).toBe(3);
    for (const bad of [0, 1.5, "3", null])
      expect(admetosOrgMembershipVersion(token({ org: { id: "o", membershipVersion: bad } }))).toBe(
        undefined,
      );
    expect(admetosOrgMembershipVersion("not-a-jwt")).toBeUndefined();
  });

  it("records no Admetos sid on a session opened any other way", async () => {
    const { auth } = fixture();
    const before = auth.options.databaseHooks!.session!.create!.before!;
    const session = { userId: "ada", token: "t" } as never;
    await expect(before(session, { path: "/sign-in/email", params: {} } as never)).resolves.toEqual(
      { data: { userId: "ada", token: "t" } },
    );
  });

  it("continues sign-out to the issuer's end-session endpoint with the ID token", async () => {
    vi.stubGlobal("fetch", issuerFetch());
    const { auth, sessions } = fixture();
    const response = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-out`, {
        method: "POST",
        headers: {
          authorization: "Bearer token-ada-laptop",
          origin: webOrigin,
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { url: string; redirect: boolean };
    expect(body.redirect).toBe(true);
    const url = new URL(body.url);
    expect(url.origin + url.pathname).toBe(`${config.issuer}/oauth2/logout`);
    expect(url.searchParams.get("id_token_hint")).toBe("header.payload.signature");
    expect(url.searchParams.get("post_logout_redirect_uri")).toBe(`${webOrigin}/login`);
    expect(url.searchParams.get("client_id")).toBe(config.clientId);
    expect(sessions()).not.toContain("ada-laptop");
  });

  it("signs out locally when the issuer has no end-session endpoint", async () => {
    endSession = false;
    vi.stubGlobal("fetch", issuerFetch());
    const { auth } = fixture();
    const response = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-out`, {
        method: "POST",
        headers: { authorization: "Bearer token-ada-laptop", origin: webOrigin },
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
  });
});
