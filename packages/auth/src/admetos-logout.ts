import { readMembershipVersion } from "@cadre/adapter-kit";
import { isSigningKeyRetired, type PrismaClient } from "@cadre/db";
import type { BetterAuthPlugin } from "better-auth";
import { decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";
import {
  ADMETOS_PROVIDER_ID,
  type AdmetosOAuthConfig,
  admetosIssuerKeys,
  admetosSubject,
} from "./admetos.js";

/**
 * OIDC Back-Channel Logout 1.0 for Sign in with Admetos. The issuer posts a
 * signed logout token when a session ends there (sign-out, a session ended from
 * the account page, every session on a password reset), and Cadre ends the
 * sessions it opened from it.
 */
export const ADMETOS_BACKCHANNEL_LOGOUT_PATH = "/api/auth/admetos/backchannel-logout";

const BACKCHANNEL_EVENT = "http://schemas.openid.net/event/backchannel-logout";
const MAX_AGE_SECONDS = 5 * 60;
const CLOCK_TOLERANCE_SECONDS = 30;

export interface AdmetosLogout {
  sid: string | null;
  sub: string | null;
  jti: string;
  /** After this the token is refused as stale, so its replay record can go. */
  acceptableUntil: Date;
}

/** Where Admetos returns a browser after it ends the session Cadre's sign-out continued to. */
export function admetosPostLogoutRedirectURI(webOrigin: string) {
  return new URL("/login", webOrigin).href;
}

export function admetosBackchannelLogoutURI(baseURL: string) {
  return new URL(ADMETOS_BACKCHANNEL_LOGOUT_PATH, baseURL).href;
}

/** When a verified ID token Better Auth stored was issued, in seconds, or undefined. */
export function admetosIssuedAt(idToken: string | null | undefined) {
  if (!idToken) return undefined;
  try {
    const { iat } = decodeJwt(idToken);
    return typeof iat === "number" && Number.isFinite(iat) ? iat : undefined;
  } catch {
    return undefined;
  }
}

/** The id of the key that signed a token, or null when it names none or is malformed. */
export function admetosKeyId(token: string | null | undefined) {
  if (!token) return null;
  try {
    const { kid } = decodeProtectedHeader(token);
    return typeof kid === "string" && kid ? kid : null;
  } catch {
    return null;
  }
}

/**
 * Whether a token was signed by a key the issuer still stands behind: it names
 * one (every Admetos key has an id, so a kid-less token could match a retired
 * key a cached set still holds) and Accounts has not retired it.
 */
export async function admetosKeyTrusted(
  prisma: PrismaClient,
  config: AdmetosOAuthConfig,
  token: string | null | undefined,
) {
  const kid = admetosKeyId(token);
  return kid !== null && !(await isSigningKeyRetired(prisma, config.issuer, kid));
}

/** The `sid` of a verified ID token Better Auth stored, or null. */
export function admetosSid(idToken: string | null | undefined) {
  if (!idToken) return null;
  try {
    const { sid } = decodeJwt(idToken);
    return typeof sid === "string" && sid ? sid.slice(0, 256) : null;
  } catch {
    return null;
  }
}

/** The id of the org a verified ID token Better Auth stored was issued for, or null. */
/** The person's role in the org their ID token names, or null. */
export function admetosOrgRole(idToken: string | null | undefined) {
  if (!idToken) return null;
  try {
    const { org } = decodeJwt(idToken);
    const role = org && typeof org === "object" ? (org as Record<string, unknown>).role : undefined;
    return typeof role === "string" && ["owner", "admin", "member"].includes(role) ? role : null;
  } catch {
    return null;
  }
}

/** The org's membership version a verified ID token Better Auth stored carries, or undefined. */
export function admetosOrgMembershipVersion(idToken: string | null | undefined) {
  if (!idToken) return undefined;
  try {
    const { org } = decodeJwt(idToken);
    return readMembershipVersion(
      org && typeof org === "object"
        ? (org as Record<string, unknown>).membershipVersion
        : undefined,
    );
  } catch {
    return undefined;
  }
}

export function admetosOrgId(idToken: string | null | undefined) {
  if (!idToken) return null;
  try {
    const { org } = decodeJwt(idToken);
    const id = org && typeof org === "object" ? (org as Record<string, unknown>).id : undefined;
    return typeof id === "string" && id && id.length <= 128 ? id : null;
  } catch {
    return null;
  }
}

/** Section 2.6: ES256 signature from the issuer's keys, iss, aud, typ, the event, no nonce, a fresh iat. */
export async function verifyAdmetosLogoutToken(
  config: AdmetosOAuthConfig,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<AdmetosLogout> {
  const { payload } = await jwtVerify(token, await admetosIssuerKeys(config, fetcher), {
    issuer: config.issuer,
    audience: config.clientId,
    algorithms: ["ES256"],
    typ: "logout+jwt",
    maxTokenAge: MAX_AGE_SECONDS,
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
  });
  if ("nonce" in payload) throw new Error("A logout token carries no nonce");
  const event = (payload.events as Record<string, unknown> | undefined)?.[BACKCHANNEL_EVENT];
  if (!event || typeof event !== "object" || Array.isArray(event))
    throw new Error("Not a back-channel logout event");
  if (typeof payload.jti !== "string" || !payload.jti || typeof payload.iat !== "number")
    throw new Error("Logout token is incomplete");
  const text = (value: unknown) =>
    typeof value === "string" && value ? value.slice(0, 256) : null;
  const sid = text(payload.sid);
  const sub = text(payload.sub);
  if (!sid && !sub) throw new Error("Logout token names no session");
  return {
    sid,
    sub,
    jti: payload.jti.slice(0, 256),
    acceptableUntil: new Date((payload.iat + MAX_AGE_SECONDS + CLOCK_TOLERANCE_SECONDS) * 1000),
  };
}

/**
 * Applies a verified logout once: with a `sid`, the Cadre sessions that Admetos
 * session opened; with only a `sub`, every session of the user it is linked to.
 * Returns false for a token already applied.
 */
export async function applyAdmetosLogout(
  prisma: PrismaClient,
  config: AdmetosOAuthConfig,
  logout: AdmetosLogout,
  now = new Date(),
) {
  await prisma.admetosLogoutToken.deleteMany({ where: { expiresAt: { lt: now } } });
  return prisma.$transaction(async (tx) => {
    const recorded = await tx.admetosLogoutToken.createMany({
      data: [{ jti: logout.jti, expiresAt: logout.acceptableUntil }],
      skipDuplicates: true,
    });
    if (recorded.count === 0) return false;
    const linked = logout.sub
      ? await tx.account.findFirst({
          where: {
            providerId: ADMETOS_PROVIDER_ID,
            accountId: admetosSubject(config, logout.sub),
          },
          select: { userId: true },
        })
      : null;
    if (logout.sid) {
      if (logout.sub && !linked) return true;
      await tx.session.deleteMany({
        where: { admetosSid: logout.sid, ...(linked ? { userId: linked.userId } : {}) },
      });
    } else if (linked) {
      await tx.session.deleteMany({ where: { userId: linked.userId } });
    }
    return true;
  });
}

/** Answers the issuer's POST before Better Auth routes it: no session, cookie or origin applies. */
export function admetosBackchannelLogout(
  prisma: PrismaClient,
  config: AdmetosOAuthConfig,
  onError?: (error: unknown) => void,
): BetterAuthPlugin {
  const refuse = () =>
    Response.json(
      { error: "invalid_request" },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  return {
    id: "admetos-backchannel-logout",
    onRequest: async (request) => {
      if (new URL(request.url).pathname.replace(/\/+$/, "") !== ADMETOS_BACKCHANNEL_LOGOUT_PATH)
        return;
      if (request.method !== "POST")
        return { response: new Response(null, { status: 405, headers: { allow: "POST" } }) };
      const body = await request.text().catch(() => "");
      const token = body.length <= 16_384 ? new URLSearchParams(body).get("logout_token") : null;
      if (!token) return { response: refuse() };
      let logout: AdmetosLogout;
      try {
        // A key Accounts retired may be stolen: what it signed ends nothing.
        if (!(await admetosKeyTrusted(prisma, config, token))) return { response: refuse() };
        logout = await verifyAdmetosLogoutToken(config, token);
      } catch {
        return { response: refuse() };
      }
      try {
        if (!(await applyAdmetosLogout(prisma, config, logout))) return { response: refuse() };
      } catch (error) {
        onError?.(error);
        // Section 2.8 allows 501 when a valid logout could not be carried out.
        return {
          response: Response.json(
            { error: "logout_failed" },
            { status: 501, headers: { "cache-control": "no-store" } },
          ),
        };
      }
      return {
        response: new Response(null, { status: 200, headers: { "cache-control": "no-store" } }),
      };
    },
  };
}
