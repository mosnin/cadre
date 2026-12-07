import {
  ADMETOS_PROVIDER_ID,
  ADMETOS_SCOPES,
  admetosBackchannelLogoutURI,
  admetosPostLogoutRedirectURI,
  hostedCallbackURL,
} from "@cadre/auth";
import type { Hono } from "hono";

export const ADMETOS_MANIFEST_PATH = "/.well-known/admetos-app.json";

/**
 * Cadre's Admetos app manifest, built from this install's own origins so every
 * self-hosted install declares its own redirect. It lists only what Cadre
 * implements: the sign-in callback, back-channel logout, the page sign-out
 * returns to, and the scopes its client requests. Cadre publishes no Admetos
 * events and its MCP endpoint takes Cadre tokens, so neither is declared.
 * Returns null when either origin is not HTTPS, which the manifest requires.
 */
export function admetosManifest(env: { authUrl: string; webOrigin: string }) {
  const web = new URL(env.webOrigin);
  const redirect = new URL(hostedCallbackURL(env.authUrl, ADMETOS_PROVIDER_ID));
  if (web.protocol !== "https:" || redirect.protocol !== "https:") return null;
  return {
    $schema: "https://admetos.com/schemas/admetos.app.schema.json",
    manifestVersion: 1,
    id: "cadre",
    name: "Cadre",
    description: "An open-source platform for persistent AI teammates.",
    homepage: `${web.origin}/`,
    publisher: { name: "Admetos", url: "https://admetos.com", firstParty: true },
    auth: {
      redirectUris: [redirect.href],
      postLogoutRedirectUris: [admetosPostLogoutRedirectURI(web.origin)],
      backchannelLogoutUri: admetosBackchannelLogoutURI(env.authUrl),
      scopes: [...ADMETOS_SCOPES],
    },
  };
}

export function mountAdmetosManifest(app: Hono, env: { authUrl: string; webOrigin: string }) {
  const manifest = admetosManifest(env);
  app.get(ADMETOS_MANIFEST_PATH, (c) =>
    manifest ? c.json(manifest, 200, { "Cache-Control": "public, max-age=300" }) : c.notFound(),
  );
}
