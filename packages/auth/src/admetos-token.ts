import {
  type ExternalAccess,
  type ExternalPrincipal,
  ExternalTokenError,
  type ExternalTokenVerifier,
  readMembershipVersion,
} from "@cadre/adapter-kit";
import { decodeProtectedHeader, type JWTPayload, type JWTVerifyGetKey, jwtVerify } from "jose";
import {
  ADMETOS_APP_ID,
  ADMETOS_PROVIDER_ID,
  type AdmetosOAuthConfig,
  admetosIssuerKeys,
  admetosSubject,
} from "./admetos.js";

/**
 * The Admetos adapter for external bearer tokens (@cadre/adapter-kit
 * ExternalTokenVerifier). Accounts signs two kinds for Cadre's audience, both
 * five-minute ES256 `at+jwt` verified offline against the issuer's keys:
 *
 *   - an agent token (ADR 0011): an agent Govern vouches for, in its own name;
 *   - a person token (ADR 0012): a person's AI client, through their org's
 *     MCP gateway, acting as that person.
 *
 * Admetos scopes are translated here and nowhere else: `context:read` reads,
 * `context:write` also executes. A token with neither grants nothing.
 *
 * A token signed by a key the issuer retired (`isRetired`, fed by Accounts'
 * `signing_key.retired`) is refused at once, whatever the cached keys hold.
 */
export const ADMETOS_APP_AUDIENCE = `urn:admetos:app:${ADMETOS_APP_ID}`;
export const ADMETOS_READ_SCOPE = "context:read";
export const ADMETOS_WRITE_SCOPE = "context:write";

const AGENT_SUBJECT_PREFIX = "agent:";
const AGENT_ROLE = "agent";
/** A person's role in an org (contracts `MemberRole`). */
const PERSON_ROLES = ["owner", "admin", "member"];
const AGENT_ID = /^agt_[A-Za-z0-9_]{8,64}$/;
/** Access tokens are issued for 300 seconds; one claiming longer is not one. */
const TOKEN_TTL_SECONDS = 300;
const KEYS_TTL_MS = 10 * 60_000;
/** An unknown `kid` reloads the keys at most this often, so tokens cannot drive fetches. */
const KEYS_RELOAD_MS = 30_000;

/** Whether claims are an agent's, by either mark (the SDK's `isAgentToken`). */
export function isAdmetosAgentToken(claims: JWTPayload) {
  const org = claims.org as { role?: unknown } | undefined;
  return (
    (typeof claims.sub === "string" && claims.sub.startsWith(AGENT_SUBJECT_PREFIX)) ||
    org?.role === AGENT_ROLE
  );
}

/** A compact JWS. Cadre's own bearer tokens (`cdr_at_…`) never are. */
export function looksLikeJwt(token: string) {
  return /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token);
}

/** Admetos scopes to Cadre access, or null when the token grants nothing here. */
export function admetosAccess(scope: unknown): ExternalAccess | null {
  const scopes = typeof scope === "string" ? scope.split(/\s+/) : [];
  if (scopes.includes(ADMETOS_WRITE_SCOPE)) return "execute";
  if (scopes.includes(ADMETOS_READ_SCOPE)) return "read";
  return null;
}

const invalid = (message = "Invalid token") => new ExternalTokenError(401, message);

export function createAdmetosTokenVerifier(
  config: AdmetosOAuthConfig,
  fetcher: typeof fetch = fetch,
  isRetired: (kid: string) => Promise<boolean> = async () => false,
): ExternalTokenVerifier {
  let keys: Promise<JWTVerifyGetKey> | null = null;
  let loadedAt = 0;
  const load = (reload: boolean) => {
    const age = Date.now() - loadedAt;
    if (!keys || age > KEYS_TTL_MS || (reload && age > KEYS_RELOAD_MS)) {
      const next = admetosIssuerKeys(config, fetcher);
      keys = next;
      loadedAt = Date.now();
      next.catch(() => {
        if (keys === next) keys = null;
      });
    }
    return keys;
  };
  const options = {
    issuer: config.issuer,
    audience: ADMETOS_APP_AUDIENCE,
    algorithms: ["ES256"],
    typ: "at+jwt",
    clockTolerance: 30,
  };
  const verify = async (token: string, reload: boolean): Promise<JWTPayload> => {
    let set: JWTVerifyGetKey;
    try {
      set = await load(reload);
    } catch {
      throw new ExternalTokenError(503, "Admetos is unavailable");
    }
    try {
      return (await jwtVerify(token, set, options)).payload;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "ERR_JWKS_NO_MATCHING_KEY" && !reload) return verify(token, true);
      throw invalid(code === "ERR_JWT_EXPIRED" ? "Token expired" : "Invalid token");
    }
  };

  return async (token: string): Promise<ExternalPrincipal> => {
    let kid: unknown;
    try {
      kid = decodeProtectedHeader(token).kid;
    } catch {
      throw invalid();
    }
    // Every Admetos key has an id. A token without one could be checked against a retired key
    // the cached set still holds, so it is refused rather than matched by algorithm alone.
    if (typeof kid !== "string" || kid.length === 0 || (await isRetired(kid))) throw invalid();
    const payload = await verify(token, false);
    if (
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number" ||
      payload.exp - payload.iat > TOKEN_TTL_SECONDS ||
      (Array.isArray(payload.aud) && payload.aud.length !== 1) ||
      typeof payload.jti !== "string" ||
      payload.jti.length < 8 ||
      typeof payload.scope !== "string" ||
      "act" in payload
    )
      throw invalid();
    const principal = isAdmetosAgentToken(payload) ? agent(payload) : person(payload);
    return principal;
  };

  function agent(payload: JWTPayload): ExternalPrincipal {
    const org = payload.org as { id?: unknown; role?: unknown } | undefined;
    const claimed = payload.agent as { id?: unknown; name?: unknown } | undefined;
    const orgId = typeof org?.id === "string" && org.id.length <= 128 ? org.id : "";
    const agentId = typeof claimed?.id === "string" && AGENT_ID.test(claimed.id) ? claimed.id : "";
    const name =
      typeof claimed?.name === "string" && claimed.name.length <= 200 ? claimed.name.trim() : "";
    if (
      !orgId ||
      !agentId ||
      !name ||
      org?.role !== AGENT_ROLE ||
      payload.sub !== `${AGENT_SUBJECT_PREFIX}${agentId}` ||
      "sid" in payload
    )
      throw invalid("Invalid agent token");
    const access = admetosAccess(payload.scope);
    if (!access) throw new ExternalTokenError(403, "This token grants nothing in Cadre");
    return {
      kind: "agent",
      issuer: config.issuer,
      orgId,
      agentId,
      name,
      access,
      expiresAt: (payload.exp as number) * 1000,
    };
  }

  function person(payload: JWTPayload): ExternalPrincipal {
    const org = payload.org as
      | { id?: unknown; role?: unknown; membershipVersion?: unknown }
      | undefined;
    if (
      typeof payload.sub !== "string" ||
      !payload.sub ||
      payload.sub.length > 200 ||
      typeof org?.id !== "string" ||
      !org.id ||
      org.id.length > 128 ||
      typeof org.role !== "string" ||
      !PERSON_ROLES.includes(org.role) ||
      typeof (payload as { client_id?: unknown }).client_id !== "string" ||
      "agent" in payload
    )
      throw invalid("Invalid person token");
    const access = admetosAccess(payload.scope);
    if (!access) throw new ExternalTokenError(403, "This token grants nothing in Cadre");
    return {
      kind: "person",
      issuer: config.issuer,
      orgId: org.id,
      providerId: ADMETOS_PROVIDER_ID,
      accountId: admetosSubject(config, payload.sub),
      access,
      ...membershipVersionOf(org),
    };
  }
}

function membershipVersionOf(org: { membershipVersion?: unknown }) {
  const membershipVersion = readMembershipVersion(org.membershipVersion);
  return membershipVersion === undefined ? {} : { membershipVersion };
}
