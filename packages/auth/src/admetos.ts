import { createHash } from "node:crypto";
import { outgoingTraceparent } from "@cadre/logging";
import { createLocalJWKSet, type JSONWebKeySet } from "jose";

/**
 * Sign in with Admetos: a standard OIDC provider. Cadre trusts the issuer's
 * discovery document for endpoints and the userinfo response for identity,
 * so pointing ADMETOS_ISSUER at another OIDC issuer keeps working.
 */
export interface AdmetosOAuthConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

export interface AdmetosIdentity {
  sub: string;
  name: string;
  email: string;
  email_verified: true;
  org?: { id: string; slug: string; name: string; role: string };
}

export const ADMETOS_PROVIDER_ID = "admetos";
/** Cadre's app id in the Admetos ecosystem: its manifest id and token audience. */
export const ADMETOS_APP_ID = "cadre";
export const ADMETOS_SCOPES = ["openid", "profile", "email", "org:read", "offline_access"];

export function admetosOAuthFromEnv(source = process.env): AdmetosOAuthConfig | undefined {
  if (source.AUTH_PROVIDER !== "admetos") return undefined;
  const issuer = new URL(source.ADMETOS_ISSUER ?? "https://accounts.admetos.org");
  if (
    issuer.protocol !== "https:" ||
    issuer.username ||
    issuer.password ||
    issuer.pathname !== "/" ||
    issuer.search ||
    issuer.hash
  )
    throw new Error("Admetos sign-in requires an HTTPS issuer origin");
  if (!source.ADMETOS_CLIENT_ID || !source.ADMETOS_CLIENT_SECRET)
    throw new Error("Admetos sign-in client is not configured");
  return {
    issuer: issuer.origin,
    clientId: source.ADMETOS_CLIENT_ID,
    clientSecret: source.ADMETOS_CLIENT_SECRET,
  };
}

export function admetosDiscoveryUrl(config: AdmetosOAuthConfig) {
  return `${config.issuer}/.well-known/openid-configuration`;
}

/** The issuer's signing keys, read through its discovery document and kept to its own origin. */
export async function admetosIssuerKeys(config: AdmetosOAuthConfig, fetcher: typeof fetch) {
  const get = async (url: string) => {
    const response = await fetcher(url, {
      headers: { traceparent: outgoingTraceparent() },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("Admetos is unavailable");
    return (await response.json()) as Record<string, unknown>;
  };
  const discovery = await get(admetosDiscoveryUrl(config));
  if (discovery.issuer !== config.issuer || typeof discovery.jwks_uri !== "string")
    throw new Error("Admetos returned an invalid discovery document");
  const jwksUri = new URL(discovery.jwks_uri);
  if (jwksUri.origin !== config.issuer) throw new Error("Admetos keys are outside the issuer");
  return createLocalJWKSet((await get(jwksUri.href)) as unknown as JSONWebKeySet);
}

async function getJson(url: string, init: RequestInit, fetcher: typeof fetch) {
  const response = await fetcher(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), traceparent: outgoingTraceparent() },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Admetos sign-in is unavailable. Try again.");
  return (await response.json()) as Record<string, unknown>;
}

/** Resolve the verified identity behind an access token, from the issuer's own userinfo endpoint. */
export async function admetosIdentity(
  config: AdmetosOAuthConfig,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<AdmetosIdentity> {
  const discovery = await getJson(admetosDiscoveryUrl(config), {}, fetcher);
  const endpoint = discovery.userinfo_endpoint;
  if (discovery.issuer !== config.issuer || typeof endpoint !== "string")
    throw new Error("Admetos returned an invalid discovery document");
  const userinfo = new URL(endpoint);
  if (userinfo.origin !== config.issuer)
    throw new Error("Admetos userinfo endpoint is outside the issuer");
  const value = await getJson(
    userinfo.href,
    { headers: { authorization: `Bearer ${accessToken}` } },
    fetcher,
  );
  if (
    typeof value.sub !== "string" ||
    !value.sub ||
    value.email_verified !== true ||
    typeof value.email !== "string" ||
    !value.email.includes("@")
  )
    throw new Error("Admetos returned an invalid verified identity");
  return {
    sub: value.sub,
    name: typeof value.name === "string" && value.name ? value.name : value.email,
    email: value.email,
    email_verified: true,
    ...(isOrg(value.org) ? { org: value.org } : {}),
  };
}

function isOrg(value: unknown): value is NonNullable<AdmetosIdentity["org"]> {
  if (!value || typeof value !== "object") return false;
  const org = value as Record<string, unknown>;
  return ["id", "slug", "name", "role"].every((k) => typeof org[k] === "string" && org[k]);
}

/** A stable local account id: the issuer plus its subject, never the email. */
export function admetosSubject(config: AdmetosOAuthConfig, subject: string) {
  return createHash("sha256").update(`${config.issuer}\0${subject}`).digest("hex");
}
