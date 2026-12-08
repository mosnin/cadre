import type {
  AdapterContext,
  ConnectorCall,
  ConnectorCatalogItem,
  ConnectorEvent,
  ConnectorTool,
  ManagedConnectorProvider,
} from "@cadre/adapter-kit";
import type { PrismaClient } from "@cadre/db";
import { type ComposioProvider, filterCatalog } from "./composio-connector.js";
import { redactConnectorPayload, sanitizeConnectorError } from "./connector-safety.js";

/**
 * Apps connected once, in the Admetos account (Admetos ADR 0035).
 *
 * Off unless ADMETOS_CONNECTIONS_URL is set with the issuer and client
 * credentials Sign in with Admetos uses. Then, for a space whose organization
 * is linked to an Admetos org, every app connection goes through the Admetos
 * connections service: the catalog is the org's toolkits, connecting opens the
 * org's connections page in Admetos, and tools run through `/v1/execute` with a
 * machine token (client credentials with `org`,
 * `resource=urn:admetos:connections`, `scope=connections:read connections:use`).
 * Cadre never holds the app's credentials.
 *
 * Composio stays the path for organizations that are not linked. For linked
 * ones it is wrapped (routeComposioByAccount) so that no call reaches it.
 */

export const ADMETOS_CONNECTOR_ID = "admetos";
/** `CONNECTIONS_AUDIENCE` in the Admetos contracts. */
export const ADMETOS_CONNECTIONS_AUDIENCE = "urn:admetos:connections";
export const ADMETOS_CONNECTIONS_SCOPE = "connections:read connections:use";
export const ADMETOS_CONNECTIONS_TIMEOUT_MS = 15_000;
const TOKEN_REFRESH_MARGIN_MS = 30_000;
const MAX_TOOLKITS_PER_DISCOVERY = 20;

export interface AdmetosConnectionsConfig {
  connectionsUrl: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}

function httpsOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Null, and Composio stays the only path, unless every value is present and HTTPS. */
export function admetosConnectionsConfigFromEnv(
  source: Record<string, string | undefined> = process.env,
): AdmetosConnectionsConfig | null {
  const connectionsUrl = source.ADMETOS_CONNECTIONS_URL?.trim();
  const clientId = source.ADMETOS_CLIENT_ID?.trim();
  const clientSecret = source.ADMETOS_CLIENT_SECRET;
  if (!connectionsUrl || !clientId || !clientSecret) return null;
  const connections = httpsOrigin(connectionsUrl);
  const issuer = httpsOrigin(source.ADMETOS_ISSUER?.trim() || "https://accounts.admetos.org");
  if (!connections || !issuer) return null;
  return { connectionsUrl: connections, issuer, clientId, clientSecret };
}

/** The Admetos org a space's organization is linked to, or null when it is not linked. */
export type AdmetosAccountResolver = (spaceId: string) => Promise<string | null>;

/** Reads the link Sign in with Admetos records on the organization, for this issuer only. */
export function admetosAccountResolver(
  prisma: Pick<PrismaClient, "space">,
  issuer: string,
): AdmetosAccountResolver {
  return async (spaceId) => {
    const space = await prisma.space.findUnique({
      where: { id: spaceId },
      select: { organization: { select: { admetosIssuer: true, admetosOrgId: true } } },
    });
    const org = space?.organization;
    if (!org?.admetosOrgId || !org.admetosIssuer) return null;
    return httpsOrigin(org.admetosIssuer) === issuer ? org.admetosOrgId : null;
  };
}

/** Where a person connects an app for their org: the Admetos account, never Cadre. */
export function admetosConnectUrl(
  config: AdmetosConnectionsConfig,
  orgId: string,
  toolkit?: string,
  returnTo?: string,
): string {
  const url = new URL(`/orgs/${encodeURIComponent(orgId)}/connections`, config.issuer);
  if (toolkit) url.searchParams.set("toolkit", toolkit);
  if (returnTo) url.searchParams.set("return_to", returnTo);
  return url.href;
}

export class AdmetosConnectionsError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AdmetosConnectionsError";
  }
}

export interface AdmetosConnectionsDeps {
  fetch?: typeof fetch;
  now?: () => number;
}

type Toolkit = { slug: string; name: string; kind?: string; usable: boolean };
type RemoteTool = {
  slug: string;
  name?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Toolkit of a tool slug as Admetos names them (`github_list_repository_issues` is `github`). */
function toolkitOf(tool: string, toolkits: string[]): string | undefined {
  return [...toolkits]
    .sort((a, b) => b.length - a.length)
    .find((slug) => tool.toLowerCase().startsWith(`${slug.toLowerCase()}_`));
}

export class AdmetosConnector implements ManagedConnectorProvider {
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly config: AdmetosConnectionsConfig,
    private readonly accountFor: AdmetosAccountResolver,
    deps: AdmetosConnectionsDeps = {},
  ) {
    this.fetchImpl = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
  }

  describe() {
    return {
      id: ADMETOS_CONNECTOR_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { discover: true, oauth: true, secretsBrokered: true },
    };
  }

  async catalog(context: AdapterContext, query?: string): Promise<ConnectorCatalogItem[]> {
    const org = await this.accountFor(context.spaceId);
    if (!org) return [];
    const toolkits = await this.toolkits(org, context.signal);
    return filterCatalog(
      toolkits.map((toolkit) => ({
        connectorId: ADMETOS_CONNECTOR_ID,
        slug: toolkit.slug,
        name: toolkit.name,
        logo: null,
        connected: toolkit.usable,
        noAuth: toolkit.kind === "no_auth",
      })),
      query ?? "",
    );
  }

  async listConnectedExternalIds(context: AdapterContext): Promise<string[]> {
    const org = await this.accountFor(context.spaceId);
    if (!org) return [];
    return (await this.toolkits(org, context.signal))
      .filter((toolkit) => toolkit.usable)
      .map((toolkit) => toolkit.slug);
  }

  async connectionReady(context: AdapterContext, externalId: string): Promise<boolean> {
    const connected = await this.listConnectedExternalIds(context);
    return connected.some((slug) => slug.toLowerCase() === externalId.toLowerCase());
  }

  /** Connecting happens in the Admetos account; Cadre only sends the person there. */
  async begin(
    request: { provider: string; redirectUrl: string },
    context: AdapterContext,
  ): Promise<{ authorizationUrl: string | null; state: string }> {
    const org = await this.accountFor(context.spaceId);
    if (!org) throw new Error("This organization is not linked to Admetos");
    if (await this.connectionReady(context, request.provider)) {
      return { authorizationUrl: null, state: request.provider };
    }
    return {
      authorizationUrl: admetosConnectUrl(this.config, org, request.provider, request.redirectUrl),
      state: request.provider,
    };
  }

  async complete(request: { state: string }): Promise<{ connectionRef: string }> {
    return { connectionRef: request.state };
  }

  /**
   * The connection belongs to the Admetos org and is shared with its other
   * apps, so disconnecting it in Cadre only stops Cadre using it (the caller
   * marks the row revoked). Removing it is done in Admetos.
   */
  async revoke(): Promise<void> {}

  async discoverTools(context: AdapterContext): Promise<ConnectorTool[]> {
    const toolkits = [
      ...new Set(
        context.connectedConnections
          ?.filter((connection) => connection.connectorId === ADMETOS_CONNECTOR_ID)
          .map((connection) => connection.externalId.toLowerCase()) ?? [],
      ),
    ].slice(0, MAX_TOOLKITS_PER_DISCOVERY);
    if (toolkits.length === 0) return [];
    const org = await this.accountFor(context.spaceId);
    if (!org) return [];
    const body = await this.request(
      org,
      `/v1/tools?toolkits=${encodeURIComponent(toolkits.join(","))}`,
      { method: "GET" },
      context.signal,
    );
    const tools = isRecord(body) && Array.isArray(body.tools) ? body.tools : [];
    return tools
      .filter((tool): tool is RemoteTool => isRecord(tool) && typeof tool.slug === "string")
      .map((tool) => ({
        name: tool.slug,
        description: tool.description || tool.name || tool.slug,
        inputSchema: isRecord(tool.inputSchema) ? tool.inputSchema : { type: "object" },
        route: {
          connectorId: ADMETOS_CONNECTOR_ID,
          toolName: tool.slug,
          resourceId: toolkitOf(tool.slug, toolkits),
        },
      }));
  }

  async *execute(call: ConnectorCall, context: AdapterContext): AsyncIterable<ConnectorEvent> {
    const org = await this.accountFor(context.spaceId).catch(() => null);
    if (!org) {
      yield { type: "error", message: "This organization is not linked to Admetos" };
      return;
    }
    const tool = call.route?.toolName ?? call.tool;
    let token: string | undefined;
    try {
      token = await this.token(org, context.signal);
      const body = await this.request(
        org,
        "/v1/execute",
        { method: "POST", body: JSON.stringify({ tool, arguments: call.args }) },
        context.signal,
        token,
      );
      if (!isRecord(body) || body.ok !== true) {
        const error = isRecord(body) && isRecord(body.error) ? body.error : {};
        const message = typeof error.message === "string" ? error.message : "The tool call failed";
        yield { type: "error", message: sanitizeConnectorError(message, [token]) };
        return;
      }
      yield { type: "result", data: redactConnectorPayload(body.data, [token]) };
    } catch (error) {
      yield { type: "error", message: sanitizeConnectorError(error, token ? [token] : []) };
    }
  }

  private async toolkits(org: string, signal: AbortSignal): Promise<Toolkit[]> {
    const body = await this.request(org, "/v1/toolkits", { method: "GET" }, signal);
    const list = isRecord(body) && Array.isArray(body.toolkits) ? body.toolkits : [];
    return list
      .filter(
        (item): item is Toolkit =>
          isRecord(item) && typeof item.slug === "string" && typeof item.name === "string",
      )
      .map((item) => ({ ...item, usable: item.usable === true }));
  }

  private async request(
    org: string,
    path: string,
    init: { method: "GET" | "POST"; body?: string },
    signal: AbortSignal,
    token?: string,
  ): Promise<unknown> {
    const bearer = token ?? (await this.token(org, signal));
    const response = await this.fetchImpl(new URL(path, this.config.connectionsUrl), {
      method: init.method,
      body: init.body,
      headers: {
        authorization: `Bearer ${bearer}`,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(ADMETOS_CONNECTIONS_TIMEOUT_MS)]),
    });
    if (response.status === 401) this.tokens.delete(org);
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok && !(init.method === "POST" && isRecord(body) && "ok" in body)) {
      const error = isRecord(body) && isRecord(body.error) ? body.error : {};
      throw new AdmetosConnectionsError(
        typeof error.code === "string" ? error.code : `http_${response.status}`,
        `Admetos connections answered ${response.status}`,
      );
    }
    return body;
  }

  private async token(org: string, signal: AbortSignal): Promise<string> {
    const hit = this.tokens.get(org);
    if (hit && this.now() < hit.expiresAt - TOKEN_REFRESH_MARGIN_MS) return hit.token;
    const response = await this.fetchImpl(new URL("/oauth2/token", this.config.issuer), {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        org,
        resource: ADMETOS_CONNECTIONS_AUDIENCE,
        scope: ADMETOS_CONNECTIONS_SCOPE,
      }).toString(),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(ADMETOS_CONNECTIONS_TIMEOUT_MS)]),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(body) || typeof body.access_token !== "string") {
      throw new AdmetosConnectionsError(
        "token_refused",
        `Admetos refused a connections token (${response.status})`,
      );
    }
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 300;
    this.tokens.set(org, { token: body.access_token, expiresAt: this.now() + expiresIn * 1000 });
    return body.access_token;
  }
}

const ADMETOS_OWNS_IT = "Apps for this organization connect in Admetos";

/**
 * Composio for organizations that are not linked to Admetos, and nothing at
 * all for those that are: every account-scoped call is answered here without
 * reaching Composio. The shared app directory (warmDirectory) has no account
 * in it and still loads.
 */
export function routeComposioByAccount(
  composio: ComposioProvider,
  accountFor: AdmetosAccountResolver,
): ComposioProvider {
  const linked = async (spaceId: string | undefined) =>
    Boolean(spaceId && (await accountFor(spaceId)));
  return {
    describe: () => composio.describe(),
    warmDirectory: () => composio.warmDirectory(),
    async listConnectedSlugs(userId: string, spaceId?: string) {
      if (await linked(spaceId)) return [];
      return composio.listConnectedSlugs(userId, spaceId);
    },
    async catalog(context, query) {
      if (await linked(context.spaceId)) return [];
      return composio.catalog(context, query);
    },
    async listConnectedExternalIds(context) {
      if (await linked(context.spaceId)) return [];
      return composio.listConnectedExternalIds(context);
    },
    async connectionReady(context, externalId) {
      if (await linked(context.spaceId)) return false;
      return composio.connectionReady(context, externalId);
    },
    async begin(request, context) {
      if (await linked(context.spaceId)) throw new Error(ADMETOS_OWNS_IT);
      return composio.begin(request, context);
    },
    async complete(request, context) {
      if (await linked(context.spaceId)) throw new Error(ADMETOS_OWNS_IT);
      return composio.complete(request, context);
    },
    async revoke(connectionRef, context) {
      if (await linked(context.spaceId)) return;
      return composio.revoke(connectionRef, context);
    },
    async discoverTools(context) {
      if (await linked(context.spaceId)) return [];
      return composio.discoverTools(context);
    },
    async resolveCall(call, context) {
      if (await linked(context.spaceId)) return undefined;
      return composio.resolveCall?.(call, context);
    },
    async *execute(call, context) {
      if (await linked(context.spaceId)) {
        yield { type: "error", message: ADMETOS_OWNS_IT };
        return;
      }
      yield* composio.execute(call, context);
    },
  };
}

/**
 * The composition roots' one call: the Admetos connector and the account
 * resolver when ADMETOS_CONNECTIONS_URL is configured, null otherwise.
 */
export function admetosConnectionsFromEnv(
  prisma: Pick<PrismaClient, "space">,
  source: Record<string, string | undefined> = process.env,
  deps: AdmetosConnectionsDeps = {},
): { connector: AdmetosConnector; accountFor: AdmetosAccountResolver } | null {
  const config = admetosConnectionsConfigFromEnv(source);
  if (!config) return null;
  const accountFor = admetosAccountResolver(prisma, config.issuer);
  return { connector: new AdmetosConnector(config, accountFor, deps), accountFor };
}

/** Wraps Composio when Admetos connections are configured; unchanged otherwise. */
export function composioForAccounts(
  composio: ComposioProvider | undefined,
  admetos: { accountFor: AdmetosAccountResolver } | null,
): ComposioProvider | undefined {
  return composio && admetos ? routeComposioByAccount(composio, admetos.accountFor) : composio;
}
