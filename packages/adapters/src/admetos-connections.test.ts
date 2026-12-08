import type { AdapterContext, ConnectorEvent } from "@cadre/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  ADMETOS_CONNECTIONS_AUDIENCE,
  type AdmetosAccountResolver,
  AdmetosConnector,
  admetosAccountResolver,
  admetosConnectionsConfigFromEnv,
  admetosConnectUrl,
  composioForAccounts,
  routeComposioByAccount,
} from "./admetos-connections.js";
import { type ComposioProvider, createConnectorStack } from "./composio-connector.js";
import { ComposioEmulator } from "./composio-emulator.js";

const config = {
  connectionsUrl: "https://connections.example.test",
  issuer: "https://accounts.example.test",
  clientId: "cadre-client",
  clientSecret: "client-secret-placeholder",
};

const LINKED_SPACE = "space-linked";
const UNLINKED_SPACE = "space-unlinked";
const accountFor: AdmetosAccountResolver = async (spaceId) =>
  spaceId === LINKED_SPACE ? "org_example" : null;

function context(spaceId: string, extra: Partial<AdapterContext> = {}): AdapterContext {
  return {
    operationId: "admetos-connections-test",
    traceId: "admetos-connections-test",
    spaceId,
    userId: "user-example",
    signal: new AbortController().signal,
    ...extra,
  };
}

type Recorded = { url: URL; method: string; body: string | undefined };

/** A fake Admetos: the token endpoint and the connections service, offline. */
function fakeAdmetos(options: { executeOk?: boolean } = {}) {
  const calls: Recorded[] = [];
  let issued = 0;
  const fetchImpl = (async (input: URL | string | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const body = typeof init?.body === "string" ? init.body : undefined;
    calls.push({ url, method: init?.method ?? "GET", body });
    const json = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.origin === config.issuer && url.pathname === "/oauth2/token") {
      issued += 1;
      return json(200, { access_token: `machine-token-${issued}`, expires_in: 300 });
    }
    if (url.origin !== config.connectionsUrl) return json(404, {});
    if (url.pathname === "/v1/toolkits") {
      return json(200, {
        toolkits: [
          { slug: "github", name: "GitHub", kind: "oauth", usable: true },
          { slug: "notion", name: "Notion", kind: "oauth", usable: false },
        ],
      });
    }
    if (url.pathname === "/v1/tools") {
      return json(200, {
        tools: [
          {
            slug: "github_list_repository_issues",
            name: "List issues",
            description: "List a repository's issues",
            inputSchema: { type: "object", properties: { repo: { type: "string" } } },
          },
        ],
      });
    }
    if (url.pathname === "/v1/execute") {
      return options.executeOk === false
        ? json(403, {
            ok: false,
            error: { code: "not_granted", message: "Not granted to machine-token-1" },
          })
        : json(200, { ok: true, data: { issues: [{ title: "Example issue" }] }, receipt: "r1" });
    }
    return json(404, {});
  }) as typeof fetch;
  return { calls, fetch: fetchImpl };
}

/** A Composio that records every account call; the linked path must leave it empty. */
function recordingComposio(): { composio: ComposioProvider; calls: string[] } {
  const emulator = new ComposioEmulator();
  const calls: string[] = [];
  const composio = new Proxy(emulator, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function" || property === "describe") return value;
      return (...args: unknown[]) => {
        calls.push(String(property));
        return value.apply(target, args);
      };
    },
  }) as ComposioProvider;
  return { composio, calls };
}

async function collect(events: AsyncIterable<ConnectorEvent>): Promise<ConnectorEvent[]> {
  const out: ConnectorEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("admetosConnectionsConfigFromEnv", () => {
  it("is off unless the service, client and an HTTPS issuer are all set", () => {
    expect(admetosConnectionsConfigFromEnv({})).toBeNull();
    expect(
      admetosConnectionsConfigFromEnv({
        ADMETOS_CONNECTIONS_URL: "https://connections.example.test/v1",
        ADMETOS_CLIENT_ID: "cadre-client",
      }),
    ).toBeNull();
    expect(
      admetosConnectionsConfigFromEnv({
        ADMETOS_CONNECTIONS_URL: "http://connections.example.test",
        ADMETOS_CLIENT_ID: "cadre-client",
        ADMETOS_CLIENT_SECRET: "client-secret-placeholder",
      }),
    ).toBeNull();
    expect(
      admetosConnectionsConfigFromEnv({
        ADMETOS_CONNECTIONS_URL: "https://connections.example.test/v1",
        ADMETOS_CLIENT_ID: "cadre-client",
        ADMETOS_CLIENT_SECRET: "client-secret-placeholder",
        ADMETOS_ISSUER: "https://accounts.example.test",
      }),
    ).toEqual(config);
  });
});

describe("admetosAccountResolver", () => {
  const prisma = (organization: { admetosIssuer: string | null; admetosOrgId: string | null }) =>
    ({
      space: { findUnique: async () => ({ organization }) },
    }) as never;

  it("answers the linked org only under the configured issuer", async () => {
    await expect(
      admetosAccountResolver(
        prisma({ admetosIssuer: "https://accounts.example.test/", admetosOrgId: "org_example" }),
        config.issuer,
      )(LINKED_SPACE),
    ).resolves.toBe("org_example");
    await expect(
      admetosAccountResolver(
        prisma({ admetosIssuer: "https://other.example.test", admetosOrgId: "org_example" }),
        config.issuer,
      )(LINKED_SPACE),
    ).resolves.toBeNull();
    await expect(
      admetosAccountResolver(
        prisma({ admetosIssuer: null, admetosOrgId: null }),
        config.issuer,
      )(UNLINKED_SPACE),
    ).resolves.toBeNull();
  });
});

describe("AdmetosConnector", () => {
  it("lists the org's toolkits and treats usable ones as connected", async () => {
    const admetos = fakeAdmetos();
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const catalog = await connector.catalog(context(LINKED_SPACE));
    expect(catalog).toEqual([
      {
        connectorId: "admetos",
        slug: "github",
        name: "GitHub",
        logo: null,
        connected: true,
        noAuth: false,
      },
      {
        connectorId: "admetos",
        slug: "notion",
        name: "Notion",
        logo: null,
        connected: false,
        noAuth: false,
      },
    ]);
    await expect(connector.connectionReady(context(LINKED_SPACE), "GitHub")).resolves.toBe(true);
    await expect(connector.connectionReady(context(LINKED_SPACE), "notion")).resolves.toBe(false);

    const token = admetos.calls.filter((call) => call.url.pathname === "/oauth2/token");
    expect(token).toHaveLength(1);
    const form = new URLSearchParams(token[0]?.body);
    expect(form.get("grant_type")).toBe("client_credentials");
    expect(form.get("org")).toBe("org_example");
    expect(form.get("resource")).toBe(ADMETOS_CONNECTIONS_AUDIENCE);
    expect(form.get("scope")).toBe("connections:read connections:use");
  });

  it("sends a person to the org's connections page in Admetos to connect an app", async () => {
    const admetos = fakeAdmetos();
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const begun = await connector.begin(
      { provider: "notion", redirectUrl: "https://cadre.example.test/app" },
      context(LINKED_SPACE),
    );
    expect(begun.authorizationUrl).toBe(
      admetosConnectUrl(config, "org_example", "notion", "https://cadre.example.test/app"),
    );
    expect(new URL(begun.authorizationUrl ?? "").pathname).toBe("/orgs/org_example/connections");
    const ready = await connector.begin(
      { provider: "github", redirectUrl: "https://cadre.example.test/app" },
      context(LINKED_SPACE),
    );
    expect(ready.authorizationUrl).toBeNull();
  });

  it("discovers and runs tools through the connections service only", async () => {
    const admetos = fakeAdmetos();
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const runContext = context(LINKED_SPACE, {
      connectedConnections: [
        { id: "c1", connectorId: "admetos", externalId: "github", displayName: "GitHub" },
        { id: "c2", connectorId: "composio", externalId: "slack", displayName: "Slack" },
      ],
    });
    const tools = await connector.discoverTools(runContext);
    expect(tools).toEqual([
      expect.objectContaining({
        name: "github_list_repository_issues",
        route: {
          connectorId: "admetos",
          toolName: "github_list_repository_issues",
          resourceId: "github",
        },
      }),
    ]);
    const discovery = admetos.calls.find((call) => call.url.pathname === "/v1/tools");
    expect(discovery?.url.searchParams.get("toolkits")).toBe("github");

    const events = await collect(
      connector.execute(
        {
          tool: "github_list_repository_issues",
          args: { repo: "example/repo" },
          executionId: "e1",
          route: tools[0]?.route,
        },
        runContext,
      ),
    );
    expect(events).toEqual([{ type: "result", data: { issues: [{ title: "Example issue" }] } }]);
    const execute = admetos.calls.find((call) => call.url.pathname === "/v1/execute");
    expect(JSON.parse(execute?.body ?? "{}")).toEqual({
      tool: "github_list_repository_issues",
      arguments: { repo: "example/repo" },
    });
    for (const call of admetos.calls) {
      expect([config.issuer, config.connectionsUrl]).toContain(call.url.origin);
    }
  });

  it("reports a refused call without echoing the token", async () => {
    const admetos = fakeAdmetos({ executeOk: false });
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const [event] = await collect(
      connector.execute(
        { tool: "github_list_repository_issues", args: {}, executionId: "e1" },
        context(LINKED_SPACE),
      ),
    );
    expect(event?.type).toBe("error");
    expect(JSON.stringify(event)).not.toContain("machine-token-1");
  });

  it("does nothing at all for an organization that is not linked", async () => {
    const admetos = fakeAdmetos();
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const unlinked = context(UNLINKED_SPACE, {
      connectedConnections: [
        { id: "c1", connectorId: "admetos", externalId: "github", displayName: "GitHub" },
      ],
    });
    await expect(connector.catalog(unlinked)).resolves.toEqual([]);
    await expect(connector.listConnectedExternalIds(unlinked)).resolves.toEqual([]);
    await expect(connector.discoverTools(unlinked)).resolves.toEqual([]);
    await expect(
      connector.begin(
        { provider: "github", redirectUrl: "https://cadre.example.test/app" },
        unlinked,
      ),
    ).rejects.toThrow("not linked");
    const [event] = await collect(
      connector.execute(
        { tool: "github_list_repository_issues", args: {}, executionId: "e1" },
        unlinked,
      ),
    );
    expect(event?.type).toBe("error");
    expect(admetos.calls).toEqual([]);
  });
});

describe("routeComposioByAccount", () => {
  it("never calls Composio for an organization linked to Admetos", async () => {
    const { composio, calls } = recordingComposio();
    const routed = routeComposioByAccount(composio, accountFor);
    const linked = context(LINKED_SPACE, {
      connectedConnections: [
        { id: "c1", connectorId: "composio", externalId: "github", displayName: "GitHub" },
      ],
    });
    await expect(routed.catalog(linked)).resolves.toEqual([]);
    await expect(routed.listConnectedExternalIds(linked)).resolves.toEqual([]);
    await expect(routed.listConnectedSlugs("user-example", LINKED_SPACE)).resolves.toEqual([]);
    await expect(routed.connectionReady(linked, "github")).resolves.toBe(false);
    await expect(routed.discoverTools(linked)).resolves.toEqual([]);
    await expect(
      routed.resolveCall?.({ tool: "GITHUB_LIST_ISSUES", args: {}, executionId: "e1" }, linked),
    ).resolves.toBeUndefined();
    await expect(
      routed.begin({ provider: "github", redirectUrl: "https://cadre.example.test/app" }, linked),
    ).rejects.toThrow("Admetos");
    await expect(routed.complete({ state: "github" }, linked)).rejects.toThrow("Admetos");
    await expect(routed.revoke("github", linked)).resolves.toBeUndefined();
    const events = await collect(
      routed.execute({ tool: "GITHUB_LIST_ISSUES", args: {}, executionId: "e1" }, linked),
    );
    expect(events).toEqual([{ type: "error", message: expect.stringContaining("Admetos") }]);
    expect(calls).toEqual([]);
  });

  it("keeps Composio for an organization that is not linked", async () => {
    const { composio, calls } = recordingComposio();
    const routed = routeComposioByAccount(composio, accountFor);
    await routed.catalog(context(UNLINKED_SPACE));
    await routed.listConnectedSlugs("user-example", UNLINKED_SPACE);
    await routed.begin(
      { provider: "github", redirectUrl: "https://cadre.example.test/app" },
      context(UNLINKED_SPACE),
    );
    expect(calls).toEqual(["catalog", "listConnectedSlugs", "begin"]);
  });

  it("leaves Composio untouched when Admetos connections are off", () => {
    const { composio } = recordingComposio();
    expect(composioForAccounts(composio, null)).toBe(composio);
    expect(composioForAccounts(undefined, { accountFor })).toBeUndefined();
  });
});

describe("the connector stack with Admetos connections on", () => {
  it("serves a linked organization's apps from Admetos and never from Composio", async () => {
    const admetos = fakeAdmetos();
    const { composio, calls } = recordingComposio();
    const connector = new AdmetosConnector(config, accountFor, { fetch: admetos.fetch });
    const stack = createConnectorStack(false, composioForAccounts(composio, { accountFor }), [
      connector,
    ]);
    const linked = context(LINKED_SPACE, {
      connectedConnections: [
        { id: "c1", connectorId: "admetos", externalId: "github", displayName: "GitHub" },
        { id: "c2", connectorId: "composio", externalId: "github", displayName: "GitHub" },
      ],
    });
    const managed = stack.connector.managedProviders();
    const catalogs = await Promise.all(managed.map((provider) => provider.catalog(linked)));
    expect(catalogs.flat().map((item) => `${item.connectorId}:${item.slug}`)).toEqual([
      "admetos:github",
      "admetos:notion",
    ]);
    const tools = (await stack.connector.discoverTools(linked)).filter(
      (tool) => tool.route?.connectorId !== "destination",
    );
    expect(tools.map((tool) => tool.route?.connectorId)).toEqual(["admetos"]);
    const events = await collect(
      stack.connector.execute(
        { tool: tools[0]?.name ?? "", args: {}, executionId: "e1", route: tools[0]?.route },
        linked,
      ),
    );
    expect(events[0]?.type).toBe("result");
    // A stale Composio route for this organization is refused without reaching Composio.
    const stale = await collect(
      stack.connector.execute(
        {
          tool: "GITHUB_LIST_ISSUES",
          args: {},
          executionId: "e2",
          route: { connectorId: "composio", toolName: "GITHUB_LIST_ISSUES" },
        },
        linked,
      ),
    );
    expect(stale[0]?.type).toBe("error");
    expect(calls).toEqual([]);
  });
});
