import { type JWTPayload, type JWTVerifyGetKey, jwtVerify } from "jose";
import { ADMETOS_APP_ID, type AdmetosOAuthConfig, admetosIssuerKeys } from "./admetos.js";

/**
 * Admetos agent tokens: a 5-minute ES256 `at+jwt` the issuer signs for an
 * agent its agent registry vouches for, verified offline against the issuer's
 * keys the way the Admetos SDK's `verifyAgentToken` does. A person's token is
 * refused here.
 */
export const ADMETOS_APP_AUDIENCE = `urn:admetos:app:${ADMETOS_APP_ID}`;

const AGENT_SUBJECT_PREFIX = "agent:";
const AGENT_ROLE = "agent";
const AGENT_ID = /^agt_[A-Za-z0-9_]{8,64}$/;
/** Agent tokens are issued for 300 seconds; one claiming longer is not one. */
const AGENT_TOKEN_TTL_SECONDS = 300;
const KEYS_TTL_MS = 10 * 60_000;
/** An unknown `kid` reloads the keys at most this often, so tokens cannot drive fetches. */
const KEYS_RELOAD_MS = 30_000;

export interface AdmetosAgent {
  orgId: string;
  agentId: string;
  name: string;
  scopes: string[];
}

export class AdmetosAgentTokenError extends Error {
  constructor(
    readonly status: 401 | 503,
    message: string,
  ) {
    super(message);
    this.name = "AdmetosAgentTokenError";
  }
}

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

export function createAdmetosAgentVerifier(
  config: AdmetosOAuthConfig,
  fetcher: typeof fetch = fetch,
) {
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
      throw new AdmetosAgentTokenError(503, "Admetos is unavailable");
    }
    try {
      return (await jwtVerify(token, set, options)).payload;
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "ERR_JWKS_NO_MATCHING_KEY" && !reload) return verify(token, true);
      throw new AdmetosAgentTokenError(
        401,
        code === "ERR_JWT_EXPIRED" ? "Agent token expired" : "Invalid agent token",
      );
    }
  };

  return async (token: string): Promise<AdmetosAgent> => {
    const payload = await verify(token, false);
    if (!isAdmetosAgentToken(payload))
      throw new AdmetosAgentTokenError(401, "A person's token cannot be used here");
    const org = payload.org as { id?: unknown; role?: unknown } | undefined;
    const agent = payload.agent as { id?: unknown; name?: unknown } | undefined;
    const orgId = typeof org?.id === "string" ? org.id : "";
    const agentId = typeof agent?.id === "string" && AGENT_ID.test(agent.id) ? agent.id : "";
    const name = typeof agent?.name === "string" && agent.name.length <= 200 ? agent.name : "";
    if (
      !orgId ||
      !agentId ||
      !name ||
      org?.role !== AGENT_ROLE ||
      payload.sub !== `${AGENT_SUBJECT_PREFIX}${agentId}` ||
      typeof payload.exp !== "number" ||
      typeof payload.iat !== "number" ||
      payload.exp - payload.iat > AGENT_TOKEN_TTL_SECONDS ||
      (Array.isArray(payload.aud) && payload.aud.length !== 1) ||
      typeof payload.jti !== "string" ||
      payload.jti.length < 8 ||
      typeof payload.scope !== "string" ||
      "act" in payload ||
      "sid" in payload
    )
      throw new AdmetosAgentTokenError(401, "Invalid agent token");
    return { orgId, agentId, name, scopes: payload.scope.split(/\s+/).filter(Boolean) };
  };
}

export type AdmetosAgentVerifier = ReturnType<typeof createAdmetosAgentVerifier>;
