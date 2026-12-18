import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { admetosSubject } from "./admetos.js";
import {
  ADMETOS_APP_AUDIENCE,
  admetosAccess,
  createAdmetosTokenVerifier,
} from "./admetos-token.js";

const config = { issuer: "https://accounts.example", clientId: "cadre", clientSecret: "test" };
type Key = Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
let key: Key;
let other: Key;
let jwks: { keys: unknown[] };

beforeAll(async () => {
  const pair = await generateKeyPair("ES256");
  key = pair.privateKey;
  other = (await generateKeyPair("ES256")).privateKey;
  jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "ES256", use: "sig" }] };
});

function issuer() {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === `${config.issuer}/.well-known/openid-configuration`)
      return Response.json({
        issuer: config.issuer,
        jwks_uri: `${config.issuer}/.well-known/jwks.json`,
      });
    if (url === `${config.issuer}/.well-known/jwks.json`) return Response.json(jwks);
    return new Response("not found", { status: 404 });
  });
}

const agentClaims = {
  org: { id: "org_abcdefgh", slug: "acme", name: "Acme", role: "agent" },
  agent: { id: "agt_0123456789", name: "triage" },
  scope: "context:read",
  client_id: "govern-web",
  app: "govern",
};

function sign(
  claims: JWTPayload = agentClaims,
  opts: {
    sub?: string;
    aud?: string | string[];
    iss?: string;
    lifetime?: number;
    iat?: number;
    typ?: string;
    kid?: string;
    signer?: Key;
  } = {},
) {
  const iat = opts.iat ?? Math.floor(Date.now() / 1000);
  return new SignJWT({ jti: "jti-12345678", ...claims })
    .setProtectedHeader({ alg: "ES256", typ: opts.typ ?? "at+jwt", kid: opts.kid ?? "k1" })
    .setIssuer(opts.iss ?? config.issuer)
    .setAudience(opts.aud ?? ADMETOS_APP_AUDIENCE)
    .setSubject(opts.sub ?? "agent:agt_0123456789")
    .setIssuedAt(iat)
    .setExpirationTime(iat + (opts.lifetime ?? 300))
    .sign(opts.signer ?? key);
}

describe("Admetos agent tokens", () => {
  it("accepts an agent token and caches the issuer's keys", async () => {
    const fetcher = issuer();
    const verify = createAdmetosTokenVerifier(config, fetcher);
    const agent = await verify(await sign());
    expect(agent).toEqual({
      kind: "agent",
      issuer: config.issuer,
      orgId: "org_abcdefgh",
      agentId: "agt_0123456789",
      name: "triage",
      access: "read",
      expiresAt: expect.any(Number),
    });
    // When the token itself expires, for a caller that reuses it (ADR 0019 publishing).
    expect(agent.kind === "agent" && agent.expiresAt).toBeGreaterThan(Date.now() + 290_000);
    await verify(await sign());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "an agent mark without the other",
      () => sign({ ...agentClaims, org: { ...agentClaims.org, role: "member" } }),
      null,
    ],
    ["another app's audience", () => sign(undefined, { aud: "urn:admetos:app:operate" }), null],
    [
      "two audiences",
      () => sign(undefined, { aud: [ADMETOS_APP_AUDIENCE, "urn:admetos:app:operate"] }),
      null,
    ],
    ["another issuer", () => sign(undefined, { iss: "https://evil.example" }), null],
    [
      "an expired token",
      () => sign(undefined, { iat: Math.floor(Date.now() / 1000) - 400 }),
      "Token expired",
    ],
    ["a lifetime over five minutes", () => sign(undefined, { lifetime: 3600 }), null],
    ["the wrong typ", () => sign(undefined, { typ: "JWT" }), null],
    ["an unknown key", () => sign(undefined, { signer: other }), null],
    [
      "a subject that is not its agent",
      () => sign(undefined, { sub: "agent:agt_9999999999" }),
      null,
    ],
    ["a session-bound token", () => sign({ ...agentClaims, sid: "s1" }), null],
  ])("refuses %s with a 401", async (_name, token, message) => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    await expect(verify(await token())).rejects.toMatchObject({
      status: 401,
      message: message ?? expect.stringMatching(/^Invalid (agent )?token$/),
    });
  });

  it("reloads the keys at most once for an unknown kid", async () => {
    const fetcher = issuer();
    const verify = createAdmetosTokenVerifier(config, fetcher);
    await expect(verify(await sign(undefined, { kid: "k2", signer: other }))).rejects.toThrow();
    await expect(verify(await sign(undefined, { kid: "k2", signer: other }))).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("refuses a token signed by a retired key at once, though the cached keys still hold it", async () => {
    const retired = new Set<string>();
    const isRetired = vi.fn(async (kid: string) => retired.has(kid));
    const verify = createAdmetosTokenVerifier(config, issuer(), isRetired);
    const token = await sign();
    await expect(verify(token)).resolves.toMatchObject({ kind: "agent" });
    retired.add("k1");
    await expect(verify(token)).rejects.toMatchObject({ status: 401, message: "Invalid token" });
    expect(isRetired).toHaveBeenLastCalledWith("k1");
  });

  it("refuses a token without a key id, so a retired key cannot sign around the check", async () => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    const iat = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ jti: "jti-12345678", ...agentClaims })
      .setProtectedHeader({ alg: "ES256", typ: "at+jwt" })
      .setIssuer(config.issuer)
      .setAudience(ADMETOS_APP_AUDIENCE)
      .setSubject("agent:agt_0123456789")
      .setIssuedAt(iat)
      .setExpirationTime(iat + 300)
      .sign(key);
    await expect(verify(token)).rejects.toMatchObject({ status: 401, message: "Invalid token" });
  });

  it("answers 503 when the issuer is unreachable, then recovers", async () => {
    const fetcher = issuer();
    fetcher.mockResolvedValueOnce(new Response("down", { status: 502 }));
    const verify = createAdmetosTokenVerifier(config, fetcher);
    await expect(verify(await sign())).rejects.toMatchObject({ status: 503 });
    await expect(verify(await sign())).resolves.toMatchObject({ agentId: "agt_0123456789" });
  });
});

const personClaims = {
  org: { id: "org_abcdefgh", slug: "acme", name: "Acme", role: "member" },
  scope: "openid context:read context:write",
  client_id: "admetos-mcp-gateway",
};

describe("Admetos person tokens", () => {
  it("accepts a person's token as the Cadre account its subject signed in as", async () => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    const person = await verify(await sign(personClaims, { sub: "usr_ada" }));
    expect(person).toEqual({
      kind: "person",
      issuer: config.issuer,
      orgId: "org_abcdefgh",
      providerId: "admetos",
      accountId: admetosSubject(config, "usr_ada"),
      access: "execute",
    });
  });

  it("carries the org's membership version, and only a well-formed one", async () => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    const at = async (membershipVersion: unknown) =>
      verify(
        await sign(
          { ...personClaims, org: { ...personClaims.org, membershipVersion } },
          { sub: "usr_ada" },
        ),
      );
    expect(await at(4)).toMatchObject({ kind: "person", membershipVersion: 4 });
    for (const bad of [0, 1.5, "4", null])
      expect(await at(bad)).not.toHaveProperty("membershipVersion");
  });

  it.each([
    [
      "a delegated token",
      () => sign({ ...personClaims, act: { sub: "agent:agt_0123456789" } }, { sub: "usr_ada" }),
    ],
    [
      "an agent role",
      () =>
        sign({ ...personClaims, org: { ...personClaims.org, role: "guest" } }, { sub: "usr_ada" }),
    ],
    ["no client", () => sign({ ...personClaims, client_id: undefined }, { sub: "usr_ada" })],
    [
      "an agent claim",
      () => sign({ ...personClaims, agent: { id: "agt_0123456789" } }, { sub: "usr_ada" }),
    ],
    ["no org", () => sign({ ...personClaims, org: undefined }, { sub: "usr_ada" })],
  ])("refuses %s with a 401", async (_name, token) => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    await expect(verify(await token())).rejects.toMatchObject({ status: 401 });
  });

  it("refuses a token that grants nothing here with a 403", async () => {
    const verify = createAdmetosTokenVerifier(config, issuer());
    await expect(
      verify(await sign({ ...personClaims, scope: "openid profile" }, { sub: "usr_ada" })),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("admetosAccess", () => {
  it("reads with context:read, executes with context:write, grants nothing otherwise", () => {
    expect(admetosAccess("context:read")).toBe("read");
    expect(admetosAccess("context:read context:write")).toBe("execute");
    expect(admetosAccess("context:write")).toBe("execute");
    expect(admetosAccess("openid events:publish")).toBeNull();
    expect(admetosAccess(undefined)).toBeNull();
  });
});
