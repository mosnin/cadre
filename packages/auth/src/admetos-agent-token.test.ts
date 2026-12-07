import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ADMETOS_APP_AUDIENCE, createAdmetosAgentVerifier } from "./admetos-agent-token.js";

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
    const verify = createAdmetosAgentVerifier(config, fetcher);
    const agent = await verify(await sign());
    expect(agent).toEqual({
      orgId: "org_abcdefgh",
      agentId: "agt_0123456789",
      name: "triage",
      scopes: ["context:read"],
    });
    await verify(await sign());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "a person's token",
      () => sign({ ...agentClaims, org: { ...agentClaims.org, role: "member" } }, { sub: "usr_1" }),
      "A person's token cannot be used here",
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
      "Agent token expired",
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
    const verify = createAdmetosAgentVerifier(config, issuer());
    await expect(verify(await token())).rejects.toMatchObject({
      status: 401,
      message: message ?? "Invalid agent token",
    });
  });

  it("reloads the keys at most once for an unknown kid", async () => {
    const fetcher = issuer();
    const verify = createAdmetosAgentVerifier(config, fetcher);
    await expect(verify(await sign(undefined, { kid: "k2", signer: other }))).rejects.toThrow();
    await expect(verify(await sign(undefined, { kid: "k2", signer: other }))).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("answers 503 when the issuer is unreachable, then recovers", async () => {
    const fetcher = issuer();
    fetcher.mockResolvedValueOnce(new Response("down", { status: 502 }));
    const verify = createAdmetosAgentVerifier(config, fetcher);
    await expect(verify(await sign())).rejects.toMatchObject({ status: 503 });
    await expect(verify(await sign())).resolves.toMatchObject({ agentId: "agt_0123456789" });
  });
});
