import {
  ADMETOS_CONSUMED_EVENTS,
  ADMETOS_EVENT_TYPES,
  ADMETOS_EVENTS_WEBHOOK_PATH,
} from "@cadre/adapters";
import {
  ADMETOS_APP_ID,
  ADMETOS_PROVIDER_ID,
  ADMETOS_READ_SCOPE,
  ADMETOS_SCOPES,
  ADMETOS_WRITE_SCOPE,
  admetosBackchannelLogoutURI,
  admetosPostLogoutRedirectURI,
  hostedCallbackURL,
} from "@cadre/auth";
import { ADMETOS_OBJECT_PATH, CADRE_OBJECT_KINDS } from "@cadre/db";
import type { Hono } from "hono";
import { ADMETOS_TOOL_DECLARATIONS } from "./admetos-tool-policy.js";

export const ADMETOS_MANIFEST_PATH = "/.well-known/admetos-app.json";

/**
 * Cadre's Admetos app manifest, built from this install's own origins so every
 * self-hosted install declares its own redirect. It lists only what Cadre
 * implements: the sign-in callback, back-channel logout, the page sign-out
 * returns to, the scopes its client requests or holds through an installation,
 * the MCP endpoint (which takes person and agent tokens for Cadre's audience)
 * with what each of its tools does (admetos-tool-policy.ts),
 * the agent scopes (read only), the events it publishes, the Govern agent and
 * Accounts membership and lifecycle events it consumes, and the records its events name, each opened through
 * /api/admetos/o on the auth origin.
 * Returns null when any origin is not HTTPS, which the manifest requires.
 */
export function admetosManifest(env: { authUrl: string; webOrigin: string; apiUrl: string }) {
  const web = new URL(env.webOrigin);
  const redirect = new URL(hostedCallbackURL(env.authUrl, ADMETOS_PROVIDER_ID));
  const api = new URL(env.apiUrl);
  if (web.protocol !== "https:" || redirect.protocol !== "https:" || api.protocol !== "https:")
    return null;
  const apiBase = api.href.replace(/\/$/, "");
  return {
    $schema: "https://admetos.org/schemas/admetos.app.schema.json",
    manifestVersion: 1,
    id: ADMETOS_APP_ID,
    name: "Cadre",
    description: "An open-source platform for persistent AI teammates.",
    homepage: `${web.origin}/`,
    publisher: { name: "Admetos", url: "https://admetos.org", firstParty: true },
    auth: {
      redirectUris: [redirect.href],
      postLogoutRedirectUris: [admetosPostLogoutRedirectURI(web.origin)],
      backchannelLogoutUri: admetosBackchannelLogoutURI(env.authUrl),
      // The events scopes are held by the installation's machine token, never asked of a person at sign-in.
      scopes: [
        ...ADMETOS_SCOPES,
        "events:publish",
        "events:subscribe",
        ADMETOS_READ_SCOPE,
        ADMETOS_WRITE_SCOPE,
        // Held by the installation's machine token too: the org's apps, connected once in Admetos.
        "connections:read",
        "connections:use",
      ],
      // An agent reads its own profile, conversation and runs; nothing more.
      agents: { scopes: [ADMETOS_READ_SCOPE] },
    },
    mcp: { url: `${apiBase}/rpc/mcp`, tools: ADMETOS_TOOL_DECLARATIONS },
    objects: Object.entries(CADRE_OBJECT_KINDS).map(([kind, { is, description }]) => ({
      kind,
      is,
      // String-built: URL would escape the template's braces.
      url: `${redirect.origin}${ADMETOS_OBJECT_PATH}/${kind}/{id}`,
      description,
    })),
    events: {
      publishes: ADMETOS_EVENT_TYPES.map((type) => ({ type })),
      subscribes: ADMETOS_CONSUMED_EVENTS.map((filter) => ({
        filter,
        endpoint: `${redirect.origin}${ADMETOS_EVENTS_WEBHOOK_PATH}`,
      })),
    },
  };
}

export function mountAdmetosManifest(
  app: Hono,
  env: { authUrl: string; webOrigin: string; apiUrl: string },
) {
  const manifest = admetosManifest(env);
  app.get(ADMETOS_MANIFEST_PATH, (c) =>
    manifest ? c.json(manifest, 200, { "Cache-Control": "public, max-age=300" }) : c.notFound(),
  );
}
