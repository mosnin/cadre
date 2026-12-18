import { createAuth } from "@cadre/auth";
import type { PrismaClient } from "@cadre/db";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ADMETOS_MANIFEST_PATH,
  admetosManifest,
  mountAdmetosManifest,
} from "./admetos-manifest.js";

const env = {
  authUrl: "https://cadre.example.com",
  webOrigin: "https://cadre.example.com",
  apiUrl: "https://cadre.example.com",
};
const issuer = "https://accounts.example.com";

describe("Admetos app manifest", () => {
  it("serves a manifest that satisfies the Admetos AppManifest contract", async () => {
    const app = new Hono();
    mountAdmetosManifest(app, env);
    const response = await app.request(ADMETOS_MANIFEST_PATH);
    expect(response.status).toBe(200);
    const manifest = AppManifest.parse(await response.json());
    expect(manifestProblems(manifest)).toEqual([]);
    expect(manifest.id).toBe("cadre");
    expect(manifest.auth.scopes).toEqual([
      "openid",
      "profile",
      "email",
      "org:read",
      "offline_access",
      "events:publish",
      "events:subscribe",
      "context:read",
      "context:write",
      "connections:read",
      "connections:use",
    ]);
    expect(manifest.auth.agents).toEqual({ scopes: ["context:read"] });
    expect(manifest.auth.postLogoutRedirectUris).toEqual(["https://cadre.example.com/login"]);
    expect(manifest.auth.backchannelLogoutUri).toBe(
      "https://cadre.example.com/api/auth/admetos/backchannel-logout",
    );
    expect(manifest.mcp).toEqual({ url: "https://cadre.example.com/rpc/mcp" });
    expect(manifest.events).toEqual({
      publishes: [
        { type: "com.admetos.cadre.run.completed" },
        { type: "com.admetos.cadre.run.failed" },
        { type: "com.admetos.cadre.agent.created" },
      ],
      subscribes: [
        {
          filter: "com.admetos.govern.agent.status_changed",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.govern.agent.deleted",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.member.removed",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.member.role_changed",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.organization.deleted",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.installation.removed",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.agent.revoked",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.person.erased",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
        {
          filter: "com.admetos.accounts.signing_key.retired",
          endpoint: "https://cadre.example.com/api/admetos/events",
        },
      ],
    });
    expect(manifest.objects.map((o) => [o.kind, o.is, o.url])).toEqual([
      ["bot", "agent", "https://cadre.example.com/api/admetos/o/bot/{id}"],
      ["conversation", "thread", "https://cadre.example.com/api/admetos/o/conversation/{id}"],
      ["routine", "work", "https://cadre.example.com/api/admetos/o/routine/{id}"],
      ["run", "run", "https://cadre.example.com/api/admetos/o/run/{id}"],
    ]);
  });

  it("declares each install's own origins", () => {
    const manifest = admetosManifest({
      authUrl: "https://api.self-hosted.example",
      webOrigin: "https://app.self-hosted.example",
      apiUrl: "https://api.self-hosted.example",
    });
    expect(manifest?.homepage).toBe("https://app.self-hosted.example/");
    expect(manifest?.auth.redirectUris).toEqual([
      "https://api.self-hosted.example/api/auth/oauth2/callback/admetos",
    ]);
    expect(manifest?.auth.postLogoutRedirectUris).toEqual([
      "https://app.self-hosted.example/login",
    ]);
    expect(manifest?.auth.backchannelLogoutUri).toBe(
      "https://api.self-hosted.example/api/auth/admetos/backchannel-logout",
    );
    // Records open on the API host, which answers the sign-in callback.
    expect(manifest && manifestProblems(AppManifest.parse(manifest))).toEqual([]);
    expect(manifest?.objects[0]?.url).toBe(
      "https://api.self-hosted.example/api/admetos/o/bot/{id}",
    );
  });

  it("serves nothing for an install without HTTPS origins", async () => {
    const app = new Hono();
    mountAdmetosManifest(app, {
      authUrl: "http://127.0.0.1:5173",
      webOrigin: "http://127.0.0.1:5173",
      apiUrl: "http://127.0.0.1:5173",
    });
    expect((await app.request(ADMETOS_MANIFEST_PATH)).status).toBe(404);
  });

  it("declares the redirect the Admetos sign-in callback answers", async () => {
    const auth = createAuth({} as PrismaClient, {
      admetosOAuth: { issuer, clientId: "cadre-test", clientSecret: "test-secret" },
      secret: "a".repeat(32),
      baseURL: env.authUrl,
      webOrigin: env.webOrigin,
    });
    const [redirect] = admetosManifest(env)?.auth.redirectUris ?? [];
    // A callback naming the wrong issuer is refused by Cadre's Admetos callback
    // route before any state is read, which proves that route owns this URI.
    const callback = await auth.handler(
      new Request(`${redirect}?code=x&state=y&iss=https://other.example`),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe(`${env.webOrigin}/login?error=oauth`);
    const other = await auth.handler(
      new Request(`${env.authUrl}/api/auth/oauth2/callback/unknown?iss=https://other.example`),
    );
    expect(other.headers.get("location")).not.toBe(`${env.webOrigin}/login?error=oauth`);
  });

  it("declares the back-channel logout URI Cadre's logout route answers", async () => {
    const auth = createAuth({} as PrismaClient, {
      admetosOAuth: { issuer, clientId: "cadre-test", clientSecret: "test-secret" },
      secret: "a".repeat(32),
      baseURL: env.authUrl,
      webOrigin: env.webOrigin,
    });
    const uri = admetosManifest(env)?.auth.backchannelLogoutUri;
    // A post with no logout token is refused by the logout route itself, not routed as unknown.
    const response = await auth.handler(
      new Request(uri!, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "",
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });
});

/*
 * A copy of `AppManifest` and `manifestProblems` from the Admetos contracts package
 * (platform/packages/contracts/src/manifest.ts, scopes.ts, ids.ts, events.ts). That package
 * is not published, and this suite stays offline, so the schema is vendored here.
 */
const HttpsUrl = z
  .string()
  .url()
  .refine((u) => new URL(u).protocol === "https:", "must be https");
const LoopbackRedirectUri = z
  .string()
  .url()
  .refine((u) => {
    const url = new URL(u);
    return (
      url.protocol === "http:" &&
      (url.hostname === "127.0.0.1" || url.hostname === "[::1]") &&
      !url.port &&
      !url.hash &&
      !url.username
    );
  });
const Slug = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*[a-z0-9]$/);
const Scope = z.enum([
  "openid",
  "profile",
  "email",
  "offline_access",
  "org:read",
  "org:admin",
  "events:publish",
  "events:subscribe",
  "context:read",
  "context:write",
  "agents:read",
  "agents:act",
  "wallet:read",
  "wallet:charge",
  "realtime:subscribe",
  "connections:read",
  "connections:use",
]);
const EVENT_TYPE_PATTERN = /^com\.admetos\.[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const TypeFilter = z.string().regex(/^com\.admetos\.([a-z0-9_.-]+|\*)(\.\*)?$/);
const AppManifest = z.object({
  $schema: z.string().optional(),
  manifestVersion: z.literal(1),
  id: Slug,
  name: z.string().min(1).max(60),
  description: z.string().min(1).max(280),
  homepage: HttpsUrl,
  publisher: z.object({
    name: z.string().min(1).max(100),
    url: HttpsUrl,
    firstParty: z.boolean().default(false),
  }),
  auth: z.object({
    redirectUris: z.array(HttpsUrl).min(1).max(10),
    postLogoutRedirectUris: z.array(HttpsUrl).max(10).default([]),
    backchannelLogoutUri: HttpsUrl.optional(),
    scopes: z
      .array(Scope)
      .min(1)
      .refine((s) => s.includes("openid"), "openid is required"),
    native: z.object({ redirectUris: z.array(LoopbackRedirectUri).min(1).max(10) }).optional(),
    agents: z.object({ scopes: z.array(Scope).min(1) }).optional(),
  }),
  events: z
    .object({
      publishes: z
        .array(
          z.object({
            type: z.string().regex(EVENT_TYPE_PATTERN),
            description: z.string().max(200).optional(),
            schema: HttpsUrl.optional(),
          }),
        )
        .max(200)
        .default([]),
      subscribes: z
        .array(z.object({ filter: TypeFilter, endpoint: HttpsUrl }))
        .max(50)
        .default([]),
    })
    .default({ publishes: [], subscribes: [] }),
  mcp: z.object({ url: HttpsUrl }).optional(),
  objects: z
    .array(
      z
        .object({
          kind: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
          is: z.enum([
            "person",
            "organization",
            "agent",
            "work",
            "document",
            "thread",
            "message",
            "meeting",
            "run",
            "file",
            "claim",
          ]),
          url: z
            .string()
            .url()
            .max(300)
            .refine((u) => u.startsWith("https://") && u.split("{id}").length === 2),
          description: z.string().max(200).optional(),
        })
        .strict(),
    )
    .max(50)
    .default([])
    .refine((o) => new Set(o.map((d) => d.kind)).size === o.length, "each kind once"),
  links: z
    .array(z.object({ pattern: z.string().max(200), description: z.string().max(200).optional() }))
    .max(50)
    .default([]),
  onboarding: z.object({ intentUrl: HttpsUrl }).optional(),
  categories: z.array(z.string().max(40)).max(5).default([]),
});

const PERSON_SCOPES: readonly string[] = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "org:admin",
];

function manifestProblems(m: z.infer<typeof AppManifest>): string[] {
  const problems: string[] = [];
  for (const p of m.events.publishes) {
    if (!p.type.startsWith(`com.admetos.${m.id}.`))
      problems.push(`publishes ${p.type} outside com.admetos.${m.id}.*`);
  }
  if (m.events.publishes.length && !m.auth.scopes.includes("events:publish"))
    problems.push("publishes events without events:publish scope");
  if (m.events.subscribes.length && !m.auth.scopes.includes("events:subscribe"))
    problems.push("subscribes to events without events:subscribe scope");
  for (const scope of m.auth.agents?.scopes ?? []) {
    if (PERSON_SCOPES.includes(scope)) problems.push(`agents.scopes: ${scope} belongs to a person`);
    else if (!m.auth.scopes.includes(scope))
      problems.push(`agents.scopes: ${scope} is not in auth.scopes`);
  }
  if (m.mcp && !m.auth.scopes.some((scope) => !PERSON_SCOPES.includes(scope)))
    problems.push("mcp needs a scope an installation can grant");
  for (const o of m.objects) {
    if ((o.is === "claim") !== (o.kind === "claim"))
      problems.push(`objects.${o.kind}: the noun claim is a claim, and only it`);
  }
  const claims = m.events.publishes.filter((p) => /\.claim\.(made|graded)$/.test(p.type));
  if (claims.length && !m.objects.some((o) => o.kind === "claim"))
    problems.push(
      `publishes ${claims.map((p) => p.type).join(", ")} without declaring the object kind claim`,
    );
  const hosts = new Set([m.homepage, ...m.auth.redirectUris].map((u) => new URL(u).host));
  for (const o of m.objects) {
    if (!hosts.has(new URL(o.url.replace("{id}", "x")).host))
      problems.push(`objects.${o.kind}: url host is not the homepage or a redirect host`);
  }
  if (m.auth.backchannelLogoutUri) {
    const host = new URL(m.auth.backchannelLogoutUri).host;
    if (!m.auth.redirectUris.some((u) => new URL(u).host === host))
      problems.push("backchannelLogoutUri host matches no redirect URI host");
  }
  return problems;
}
