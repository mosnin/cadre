import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type {
  BillingProvider,
  JobPublisher,
  ManagedConnectorProvider,
  MessagingSurface,
  RealtimeFanout,
  SandboxProvider,
  TransactionalEmailProvider,
} from "@cadre/adapter-kit";
import {
  admetosConnectionsFromEnv,
  applyMessagingOutboundStatus,
  ChatSdkMessagingSurface,
  CompanyWorkspaces,
  ComposioConnector,
  type ComposioProvider,
  ConnectedMemoryProviderResolver,
  type ConnectorRegistry,
  companyWorkspaceConfig,
  composioForAccounts,
  createBackgroundJobHandlers,
  createCompanyOsWorkforce,
  createConnectorStack,
  createDurableStorage,
  createJobReconciler,
  createMessagingContextLoader,
  createOperateWork,
  createRunExecutor,
  createRunSandbox,
  createRunSecretWriter,
  createWebProvider,
  type DestinationEmulator,
  destroyBot,
  E2BEnvironmentSandbox,
  EmailEmulator,
  EncryptedSecretStore,
  EnvironmentService,
  ExpoPushProvider,
  FakeEnvironmentSandbox,
  flyOptions,
  GraphileJobPublisher,
  InMemoryJobQueue,
  InMemoryRealtimeFanout,
  InstalledConnectorProvider,
  isComposioEnabled,
  isMessagingSurfaceEnabled,
  isPipedreamEnabled,
  McpConnector,
  McpOAuthBroker,
  messagingPlatformsFromEnv,
  modalOptions,
  operateCredentialFrom,
  PiAgentRuntime,
  PiOAuthLogins,
  PipedreamConnector,
  PostgresRealtimeFanout,
  PrismaEnvironmentStore,
  pipedreamConfigFromEnv,
  pushTokenPath,
  type RemoteConnectorDependencies,
  ScriptedAgentRuntime,
  SmtpEmailProvider,
  SpaceMemoryProviderResolver,
  StripeBillingProvider,
  startAdmetosEventConsumer,
  startAdmetosEventPublishing,
  startEnvironmentReaper,
  VercelEnvironmentSandbox,
  WorkspaceIntegrations,
  workspaceProviderOverridesFromEnv,
} from "@cadre/adapters";
import {
  ADMETOS_PROVIDER_ID,
  admetosOAuthFromEnv,
  admetosSubject,
  blockedAuthPaths,
  companyOsOAuthFromEnv,
  createAdmetosTokenVerifier,
  createAuth,
  createCompanyOsCredential,
} from "@cadre/auth";
import { allowsRoute } from "@cadre/auth/codex-oauth";
import { signupPolicyFromEnv } from "@cadre/core";
import {
  createDb,
  createThreadEvents,
  isSigningKeyRetired,
  type PrismaClient,
  provisionMessagingIdentity,
  requireMembership,
} from "@cadre/db";
import {
  createServiceLogger,
  enrichLogContext,
  getLogger,
  installLogger,
  type Logger,
  SERVICE_NAMES,
} from "@cadre/logging";
import { requestLogging } from "@cadre/logging/hono";
import { MarkdownMemoryStore } from "@cadre/memory";
import { ORPCError, onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { mountAdmetosEvents } from "./admetos-events-http.js";
import { mountAdmetosManifest } from "./admetos-manifest.js";
import { mountAdmetosObjects } from "./admetos-objects.js";
import { admetosToolListing, targetArguments } from "./admetos-tool-policy.js";
import { EXTERNAL_RPC_ENV, type ExternalRpcCaller, mountCodexMcp } from "./codex-mcp-http.js";
import { mountCodexOAuth } from "./codex-oauth-http.js";
import { mountCompanyWorkspaceRoutes } from "./company-workspaces.js";
import { CREDENTIAL_FAILURE_RULE, createFailureLimiter } from "./credential-failures.js";
import { type AppEnv, loadEnv } from "./env.js";
import { externalMcpAccess } from "./external-access.js";
import { createMessagingInboundHandler } from "./messaging-inbound.js";
import { mountMessagingWebhookRoutes } from "./messaging-webhook.js";
import { mountOperateWorkRoutes } from "./operate-work.js";
import { createRouter } from "./router.js";
import { apiSecurityHeaders } from "./security-headers.js";
import { mountVoiceHttpRoutes } from "./voice.js";
import { mountWebhookHttpRoutes } from "./webhook.js";
import { mountWorkforceRoutes } from "./workforce.js";
import { mountWorkspaceIntegrationRoutes } from "./workspace-integrations.js";

export interface AppHandles {
  app: Hono;
  prisma: PrismaClient;
  jobs: JobPublisher;
  sandbox: SandboxProvider;
  connector: DestinationEmulator;
  composio?: ComposioProvider;
  connectors: ConnectorRegistry;
  messaging?: MessagingSurface;
  email?: TransactionalEmailProvider;
  executor: ReturnType<typeof createRunExecutor>;
  stop: () => Promise<void>;
}

export async function createApp(
  overrides: Partial<AppEnv> & {
    prisma?: PrismaClient;
    realtime?: RealtimeFanout;
    composio?: ComposioProvider;
    pipedream?: ManagedConnectorProvider;
    messaging?: MessagingSurface;
    email?: TransactionalEmailProvider;
    billing?: BillingProvider;
    remoteConnectors?: RemoteConnectorDependencies;
    logger?: Logger;
  } = {},
): Promise<AppHandles> {
  const {
    billing: billingOverride,
    prisma: prismaOverride,
    realtime: realtimeOverride,
    composio: composioOverride,
    pipedream: pipedreamOverride,
    messaging: messagingOverride,
    email: emailOverride,
    remoteConnectors,
    logger: loggerOverride,
    ...envOverrides
  } = overrides;
  const env = { ...loadEnv(process.env), ...envOverrides };
  const logger = loggerOverride ?? createServiceLogger({ service: SERVICE_NAMES.api });
  installLogger(logger);
  const created = prismaOverride
    ? { prisma: prismaOverride, pool: undefined }
    : createDb(env.databaseUrl);
  const { prisma } = created;
  created.pool?.on("error", () => undefined);
  const realtime =
    realtimeOverride ??
    (created.pool
      ? new PostgresRealtimeFanout({
          connectionString: env.realtimeDatabaseUrl,
          publisher: created.pool,
        })
      : new InMemoryRealtimeFanout());
  const secrets = new EncryptedSecretStore(env.encryptionKey);
  const events = createThreadEvents(prisma, realtime, {
    runSecretWriter: createRunSecretWriter(secrets),
  });
  const environmentSignupPolicy = signupPolicyFromEnv(env);
  // Multiple API/worker processes can start against an empty database together.
  await prisma.deploymentSettings.createMany({
    data: {
      id: "default",
      signupsEnabled: environmentSignupPolicy.enabled,
      signupAllowlist: environmentSignupPolicy.allowlist.join(","),
      signupPolicyInitialized: true,
    },
    skipDuplicates: true,
  });
  const deploymentSettings = await prisma.deploymentSettings.findUniqueOrThrow({
    where: { id: "default" },
  });
  if (!deploymentSettings.signupPolicyInitialized) {
    // Older versions created this row with schema defaults even though auth
    // still enforced the environment policy. Copy that effective policy once
    // so upgrades preserve behavior before Settings becomes authoritative.
    await prisma.deploymentSettings.updateMany({
      where: { id: "default", signupPolicyInitialized: false },
      data: {
        signupsEnabled: environmentSignupPolicy.enabled,
        signupAllowlist: environmentSignupPolicy.allowlist.join(","),
        signupPolicyInitialized: true,
      },
    });
  }

  const jobKind = env.wakeupDriver;
  const inMemoryJobs = jobKind === "memory" ? new InMemoryJobQueue() : undefined;
  const jobs = inMemoryJobs ?? new GraphileJobPublisher(env.databaseUrl);
  const sandbox: SandboxProvider = createRunSandbox(env.sandboxProvider, {
    supervisorUrl: env.sandboxSupervisorUrl,
    supervisorToken: env.sandboxSupervisorToken,
    modal: modalOptions(),
    fly: flyOptions(),
    e2bApiKey: env.e2bApiKey,
    daytonaApiKey: env.daytonaApiKey,
    daytonaApiUrl: env.daytonaApiUrl,
    daytonaTarget: env.daytonaTarget,
    boxApiKey: env.boxApiKey,
    boxApiUrl: env.boxApiUrl,
    dataDir: env.dataDir,
    prisma,
  });
  const mcpOAuth = new McpOAuthBroker(prisma, secrets, remoteConnectors);
  const localMemoryProviders = new SpaceMemoryProviderResolver(prisma, secrets);
  const oauthLogins = new PiOAuthLogins();
  const { home, artifacts } = createDurableStorage(env.dataDir);
  const memory = new MarkdownMemoryStore(prisma);
  const workspaceConfig = companyWorkspaceConfig();
  const companyWorkspaces =
    workspaceConfig && created.pool
      ? new CompanyWorkspaces({
          prisma,
          pool: created.pool,
          secrets,
          config: workspaceConfig,
          webOrigin: env.webOrigin,
        })
      : undefined;
  const workspaceIntegrations = created.pool
    ? new WorkspaceIntegrations({
        prisma,
        pool: created.pool,
        secrets,
        webOrigin: env.webOrigin,
        providers: workspaceProviderOverridesFromEnv(process.env),
      })
    : undefined;
  const memoryProviders = new ConnectedMemoryProviderResolver(
    localMemoryProviders,
    workspaceIntegrations,
  );
  const mcp = new McpConnector(
    prisma,
    secrets,
    {
      // Company OS servers stay refused while Company OS is not configured.
      prepareCompanyWorkspace: companyWorkspaces
        ? (context) => companyWorkspaces.prepare(context)
        : undefined,
      prepareWorkspaceIntegrations: workspaceIntegrations
        ? (context) => workspaceIntegrations.prepare(context)
        : undefined,
      stdioEnabled: env.mcpStdioEnabled,
      allowedCommands: env.mcpStdioAllowedCommands,
      network: remoteConnectors,
    },
    mcpOAuth,
  );
  const pipedreamConfig = pipedreamConfigFromEnv(env);
  const pipedream =
    pipedreamOverride ??
    (isPipedreamEnabled(pipedreamConfig) ? new PipedreamConnector(pipedreamConfig) : undefined);
  const messagingPlatforms = messagingPlatformsFromEnv(env);
  const messaging =
    messagingOverride ??
    (isMessagingSurfaceEnabled(messagingPlatforms, {
      deploymentModelKey: env.deploymentModelKey,
      openSignup: env.messagingOpenSignup,
    })
      ? new ChatSdkMessagingSurface(messagingPlatforms)
      : undefined);
  const localEmailEmulator =
    !emailOverride && !env.smtpUrl && env.emailEmulator
      ? new EmailEmulator((message) => {
          getLogger().info("email emulator captured message", {
            "email.subject": message.subject,
          });
        })
      : undefined;
  if (localEmailEmulator && !isLoopbackHost(env.apiHost)) {
    throw new Error("EMAIL_EMULATOR requires API_HOST to be a loopback host");
  }
  const email: TransactionalEmailProvider | undefined =
    emailOverride ??
    (env.smtpUrl
      ? new SmtpEmailProvider({ url: env.smtpUrl, from: env.emailFrom ?? "" })
      : localEmailEmulator);
  const installed = new InstalledConnectorProvider(prisma, secrets, remoteConnectors);
  // Organizations linked to an Admetos org connect apps once, in their Admetos account; Composio stays for the rest.
  const admetosConnections = admetosConnectionsFromEnv(prisma);
  const stack = createConnectorStack(
    false,
    composioForAccounts(
      composioOverride ??
        (isComposioEnabled(env.composioApiKey) ? new ComposioConnector() : undefined),
      admetosConnections,
    ),
    [
      installed,
      ...(admetosConnections ? [admetosConnections.connector] : []),
      ...(pipedream ? [pipedream] : []),
      mcp,
    ],
  );
  const connector = stack.destination;
  await connector.start();
  void stack.composio?.warmDirectory().catch(() => undefined);
  void pipedream?.warmDirectory?.().catch(() => undefined);
  const runtime =
    env.agentRuntime === "scripted" ? new ScriptedAgentRuntime() : new PiAgentRuntime();
  const notifications = new ExpoPushProvider(env.dataDir);
  const companyOsOAuth = companyOsOAuthFromEnv();
  const admetosOAuth = admetosOAuthFromEnv();
  const hostedSignIn = companyOsOAuth ? "convex-company-os" : admetosOAuth ? "admetos" : undefined;
  const auth = createAuth(prisma, {
    companyOsOAuth,
    admetosOAuth,
    secret: env.authSecret,
    baseURL: env.authUrl,
    webOrigin: env.webOrigin,
    signupsEnabled: env.signupsEnabled,
    signupAllowlist: env.signupAllowlist,
    email,
    onEmailError: (error) => getLogger().error("transactional email delivery failed", error),
    onLogoutError: (error) => getLogger().error("Admetos back-channel logout failed", error),
    extraOrigins: [
      "cadre://",
      "exp://",
      "exp://*",
      "http://localhost:8081",
      "http://127.0.0.1:8081",
      "http://localhost:19006",
      "http://127.0.0.1:19006",
    ],
    beforeDeleteUser: async (userId) => {
      const bots = await prisma.bot.findMany({
        where: { userId },
        select: { id: true, spaceId: true, name: true, archivedAt: true },
      });
      await Promise.all(
        bots.map((bot) =>
          destroyBot(
            { prisma, sandbox, home, jobs, artifacts, dataDir: env.dataDir },
            bot,
            {
              operationId: `account-delete:${userId}`,
              traceId: `account-delete:${userId}`,
              spaceId: bot.spaceId,
              userId,
              botId: bot.id,
              signal: new AbortController().signal,
            },
            { deleteMemories: true },
          ),
        ),
      );
      await rm(pushTokenPath(env.dataDir, userId), { force: true }).catch(() => undefined);
    },
  });
  const executor = createRunExecutor({
    prisma,
    runtime,
    sandbox,
    memory,
    memoryProviders,
    home,
    artifacts,
    connector: stack.connector,
    connectors: stack.connector,
    listConnectedPluginSlugs: stack.composio?.listConnectedSlugs.bind(stack.composio),
    secrets: [env.deploymentModelKey ?? "", env.composioApiKey ?? ""].filter(Boolean),
    secretStore: secrets,
    deploymentModelKey: env.deploymentModelKey,
    dataDir: env.dataDir,
    notifications,
    jobs,
    events,
    messaging: messaging ? createMessagingContextLoader(prisma) : undefined,
    web: createWebProvider(),
  });

  const jobHandlers = createBackgroundJobHandlers({
    executor,
    prisma,
    sandbox,
    home,
    jobs,
    events,
    workerId: "api",
    runtime,
    secretStore: secrets,
    memoryProviders,
    deploymentModelKey: env.deploymentModelKey,
    messaging,
  });
  if (inMemoryJobs) {
    await inMemoryJobs.start(jobHandlers);
  }
  const reconciler = inMemoryJobs ? createJobReconciler({ prisma, jobs }) : undefined;
  reconciler?.start();
  // Inert unless the Admetos event bus is configured; drains here only without a separate worker.
  const admetosEvents = startAdmetosEventPublishing(prisma, { drain: Boolean(inMemoryJobs) });
  // Inert unless sign-in, the bus and ADMETOS_WEBHOOK_SECRET_KEY are configured:
  // Govern's agent lifecycle and Accounts' membership changes.
  const admetosConsumer = admetosOAuth
    ? startAdmetosEventConsumer(prisma, {
        // The route lives on the auth origin, where the manifest declares it.
        apiUrl: env.authUrl,
        reconcile: true,
        personAccount: (subject) => ({
          providerId: ADMETOS_PROVIDER_ID,
          accountId: admetosSubject(admetosOAuth, subject),
        }),
      })
    : null;

  const deploymentVoice =
    ["modal", "fly"].includes(env.sandboxProvider) && env.deploymentVoiceKey
      ? { provider: "openai", apiKey: env.deploymentVoiceKey, voiceId: "coral" }
      : undefined;
  const environments = createEnvironmentService(env, prisma);
  // Expired environments and snapshots are released at the provider, not only forgotten here.
  const environmentReaper = environments ? startEnvironmentReaper(environments) : undefined;
  const router = createRouter({
    environments,
    admin: {
      emails: env.adminEmails,
      bootstrapTokenHash: env.adminBootstrapTokenHash,
      billing:
        billingOverride ??
        (env.stripeSecretKey ? new StripeBillingProvider(env.stripeSecretKey) : undefined),
    },
    deploymentVoice,
    prisma,
    events,
    auth,
    jobs,
    sandbox,
    memory,
    memoryProviders,
    home,
    secrets,
    oauthLogins,
    mcpOAuth,
    composio: stack.composio,
    connectors: stack.connector,
    remoteConnectors,
    artifacts,
    dataDir: env.dataDir,
    notifications,
    messaging: {
      enabled: Boolean(messaging),
      providers: messaging?.platforms().map((platform) => platform.provider) ?? [],
      openSignup: env.messagingOpenSignup,
    },
    env: {
      agentRuntime: env.agentRuntime,
      defaultProvider: env.defaultProvider,
      defaultModel: env.defaultModel,
      deploymentModelKey: env.deploymentModelKey,
      webOrigin: env.webOrigin,
      screenProxySecret: env.screenProxySecret,
      screenGatewayOrigin: env.screenGatewayOrigin,
      sandboxProvider: env.sandboxProvider,
      gitSha: env.gitSha,
      updaterUrl: env.updaterUrl,
      updaterToken: env.updaterToken,
      imageTag: env.imageTag,
    },
  });
  const rpc = new RPCHandler(router, {
    clientInterceptors: [onError((error, { path }) => logUnexpectedRpcError(error, path))],
  });
  if (companyOsOAuth && !created.pool) throw new Error("Company OS OAuth requires PostgreSQL");
  const oauthCredential = companyOsOAuth
    ? createCompanyOsCredential(auth, companyOsOAuth, created.pool!)
    : undefined;
  const getSession = async (headers: Headers) => {
    const session = await auth.api.getSession({ headers });
    if (session) {
      const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { suspendedAt: true },
      });
      if (!user || user.suspendedAt) return null;
    }
    if (session && oauthCredential) {
      try {
        await oauthCredential(session.user.id);
      } catch {
        return null;
      }
    }
    return session;
  };
  const app = new Hono();
  app.use("*", requestLogging(logger));
  app.use("*", apiSecurityHeaders());
  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return env.webOrigin;
        return isTrustedOrigin(origin, env) ? origin : "";
      },
      credentials: true,
    }),
  );
  mountAdmetosManifest(app, env);
  mountAdmetosEvents(app, admetosConsumer?.deliveryDeps ?? null);
  mountAdmetosObjects(app, {
    prisma,
    webOrigin: env.webOrigin,
    userId: async (request) => (await getSession(sessionHeaders(request)))?.user.id ?? null,
  });
  app.get("/api/v1/company-os", async (c) => {
    const session = await auth.api.getSession({ headers: sessionHeaders(c.req.raw) });
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    if (!oauthCredential) return c.json({ connected: false });
    try {
      const { identity } = await oauthCredential(session.user.id);
      return c.json({ connected: true, company: identity.company });
    } catch {
      return c.json({ connected: false });
    }
  });
  app.get("/api/auth/capabilities", (c) =>
    c.json({
      provider: hostedSignIn ?? "local",
      hosted: ["modal", "fly"].includes(env.sandboxProvider),
      companyOsOrigin: companyOsOAuth?.origin ?? null,
      webOrigin: env.webOrigin,
      passwordReset: !hostedSignIn && Boolean(email),
      resetUrl: email ? new URL("/reset-password", env.webOrigin).href : null,
    }),
  );
  if (localEmailEmulator && env.nodeEnv === "development") {
    app.get(
      "/api/dev/emails",
      () =>
        new Response(JSON.stringify(localEmailEmulator.sent), {
          headers: { "cache-control": "no-store", "content-type": "application/json" },
        }),
    );
  }
  app.on(["GET", "POST"], "/api/auth/*", async (c) => {
    const path = new URL(c.req.url).pathname.replace("/api/auth", "").replace(/\/+$/, "");
    if (
      hostedSignIn &&
      [
        "/get-access-token",
        "/refresh-token",
        "/account-info",
        "/sign-in/email",
        "/sign-up/email",
        "/change-password",
        "/set-password",
        "/request-password-reset",
        "/reset-password",
      ].some((p) => path === p)
    )
      return c.json({ error: "Use hosted sign-in" }, 404);
    if (companyOsOAuth && path === "/get-session") {
      return c.json(await getSession(sessionHeaders(c.req.raw)), 200, {
        "Cache-Control": "no-store",
      });
    }
    if (blockedAuthPaths.some((blocked) => path.startsWith(blocked))) {
      return c.json({ error: "Not available in version 1" }, 404);
    }
    return auth.handler(c.req.raw);
  });
  // Failing credentials on the MCP and OAuth endpoints, counted per address in Postgres.
  const credentialFailures = created.pool
    ? createFailureLimiter(created.pool, CREDENTIAL_FAILURE_RULE, Date.now, env.clientAddress)
    : null;
  const codexOAuth = mountCodexOAuth(app, {
    pool: created.pool,
    apiUrl: env.apiUrl,
    webOrigin: env.webOrigin,
    session: getSession,
    failures: credentialFailures,
  });
  mountCodexMcp(
    app,
    codexOAuth,
    env.apiUrl,
    admetosOAuth
      ? {
          ...externalMcpAccess(
            prisma,
            createAdmetosTokenVerifier(admetosOAuth, fetch, (kid) =>
              isSigningKeyRetired(prisma, admetosOAuth.issuer, kid),
            ),
            admetosEvents,
          ),
          // Admetos principals see the policy the gateway was told, and may name a bot by its URN.
          listing: (tool) => admetosToolListing(tool.name, tool.annotations?.idempotentHint),
          callArguments: targetArguments,
        }
      : null,
    credentialFailures,
  );
  app.use("/rpc/*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && !isTrustedOrigin(origin, env)) {
      return c.json({ error: "Untrusted request origin" }, 403);
    }
    // Set only by the MCP endpoint's in-process request for a verified outside person.
    const external = (c.env as Record<string, ExternalRpcCaller | undefined> | undefined)?.[
      EXTERNAL_RPC_ENV
    ];
    if (external && !allowsRoute(external.scope, new URL(c.req.url).pathname))
      return c.json({ error: "OAuth access is unavailable for this operation" }, 403);
    const bearer = external
      ? undefined
      : c.req.header("authorization")?.match(/^Bearer (cdr_at_[A-Za-z0-9_-]+)$/i)?.[1];
    const delegated = external
      ? { userId: external.userId }
      : bearer
        ? await codexOAuth?.authenticate(bearer, new URL(c.req.url).pathname)
        : null;
    if (bearer && !delegated)
      return c.json({ error: "OAuth access is unavailable for this operation" }, 403);
    if (delegated && oauthCredential) {
      try {
        await oauthCredential(delegated.userId);
      } catch {
        return c.json({ error: "Sign in again" }, 401);
      }
    }
    const session = bearer || external ? null : await getSession(sessionHeaders(c.req.raw));
    const userId = delegated?.userId ?? session?.user.id;
    const requestedSpaceId = external ? external.spaceId : c.req.header("x-cadre-space-id");
    const actor = userId
      ? await requireMembership(prisma, userId, requestedSpaceId).catch(() => null)
      : null;
    if (actor) {
      enrichLogContext({ "user.id": actor.userId, "space.id": actor.spaceId });
    }
    const { matched, response } = await rpc.handle(c.req.raw, {
      prefix: "/rpc",
      context: { actor, signal: c.req.raw.signal, sessionId: session?.session.id },
    });
    if (matched) return c.newResponse(response.body, response);
    await next();
  });
  mountVoiceHttpRoutes(app, { prisma, secrets, deploymentVoice }, async (c) => {
    const session = await getSession(sessionHeaders(c.req.raw));
    if (!session?.user) return null;
    const actor = await requireMembership(
      prisma,
      session.user.id,
      c.req.header("x-cadre-space-id"),
    ).catch(() => null);
    if (actor) enrichLogContext({ "user.id": actor.userId, "space.id": actor.spaceId });
    return actor;
  });
  mountCompanyWorkspaceRoutes(
    app,
    companyWorkspaces,
    async (c) => {
      const session = await getSession(sessionHeaders(c.req.raw));
      if (!session?.user) return null;
      const actor = await requireMembership(
        prisma,
        session.user.id,
        c.req.header("x-cadre-space-id"),
      ).catch(() => null);
      return actor ? { actor, sessionId: session.session.id } : null;
    },
    env.webOrigin,
  );
  mountWorkspaceIntegrationRoutes(
    app,
    workspaceIntegrations,
    async (c) => {
      const session = await getSession(sessionHeaders(c.req.raw));
      if (!session?.user) return null;
      const actor = await requireMembership(
        prisma,
        session.user.id,
        c.req.header("x-cadre-space-id"),
      ).catch(() => null);
      return actor ? { actor, sessionId: session.session.id } : null;
    },
    env.webOrigin,
  );
  mountWorkforceRoutes(
    app,
    createCompanyOsWorkforce({
      prisma,
      pool: created.pool,
      secrets,
      events,
      jobs,
      oauthCredential,
    }),
    async (c) => {
      const session = await getSession(sessionHeaders(c.req.raw));
      if (!session?.user) return null;
      return requireMembership(prisma, session.user.id, c.req.header("x-cadre-space-id")).catch(
        () => null,
      );
    },
    env.webOrigin,
  );
  if (workspaceIntegrations && created.pool)
    mountOperateWorkRoutes(
      app,
      createOperateWork({
        prisma,
        pool: created.pool,
        events,
        jobs,
        credential: operateCredentialFrom(workspaceIntegrations),
      }),
      async (c) => {
        const session = await getSession(sessionHeaders(c.req.raw));
        if (!session?.user) return null;
        return requireMembership(prisma, session.user.id, c.req.header("x-cadre-space-id")).catch(
          () => null,
        );
      },
      env.webOrigin,
    );
  mountWebhookHttpRoutes(app, { prisma, secrets, events, jobs });
  // Messaging webhooks only exist when the surface is enabled.
  if (messaging) {
    const inbound = createMessagingInboundHandler({
      prisma,
      events,
      jobs,
      provision: (request, policyEnv) => provisionMessagingIdentity(prisma, request, policyEnv),
      openSignup: env.messagingOpenSignup,
      signupPolicy: {
        signupsEnabled: env.signupsEnabled,
        signupAllowlist: env.signupAllowlist,
      },
      typing: (threadId) => {
        // Keep conversation addresses out of trace ids — those reach logs
        // and telemetry, a different trust boundary than the database.
        const operationId = `messaging.typing:${randomUUID()}`;
        return messaging.sendTyping(threadId, {
          operationId,
          traceId: operationId,
          spaceId: "",
          userId: "",
          // Cosmetic side call: the wait is bounded so a stalled vendor
          // response never holds our callback chain (the Chat SDK adapter
          // API cannot cancel the underlying request itself).
          signal: AbortSignal.timeout(2000),
        });
      },
    });
    messaging.onInbound(async (event) => {
      if (event.type === "message") await inbound(event);
      else await applyMessagingOutboundStatus(prisma, event);
    });
    mountMessagingWebhookRoutes(app, { messaging });
  }

  app.get("/health", (c) =>
    c.json({
      ok: true,
      runtime: env.agentRuntime,
      sandbox: env.sandboxProvider,
      composio: Boolean(stack.composio),
      pipedream: Boolean(pipedream),
      messaging: Boolean(messaging),
      email: email?.describe().id ?? null,
      jobs: jobKind,
      realtime: realtime.describe().id,
      revision: env.gitSha ?? null,
    }),
  );

  return {
    app,
    prisma,
    jobs,
    sandbox,
    connector,
    composio: stack.composio,
    connectors: stack.connector,
    messaging,
    email,
    executor,
    stop: async () => {
      oauthLogins.abortAll();
      await email?.drain?.();
      await reconciler?.stop();
      await environmentReaper?.stop();
      admetosEvents?.stop();
      admetosConsumer?.stop();
      await jobs.close();
      await realtime.close();
      await connector.stop();
      await mcp.close();
      await prisma.$disconnect().catch(() => undefined);
      await created.pool?.end().catch(() => undefined);
      await logger.flush({ timeoutMs: 2_000 });
    },
  };
}

/** Environments as values: none unless a provider is chosen, so the routes answer 501. */
export function createEnvironmentService(env: AppEnv, prisma: PrismaClient) {
  const store = new PrismaEnvironmentStore(prisma);
  switch (env.environmentProvider) {
    case "e2b":
      return new EnvironmentService({
        provider: new E2BEnvironmentSandbox({
          apiKey: env.e2bApiKey!,
          templates: env.environmentE2bTemplates,
        }),
        store,
      });
    case "vercel":
      return new EnvironmentService({
        provider: new VercelEnvironmentSandbox({ credentials: env.vercelCredentials }),
        store,
      });
    case "fake":
      return new EnvironmentService({ provider: new FakeEnvironmentSandbox(), store });
    default:
      return undefined;
  }
}

function isTrustedOrigin(origin: string, env: AppEnv) {
  if (!origin) return true;
  if (origin === env.webOrigin || origin === env.apiUrl || origin === env.authUrl) return true;
  if (origin.startsWith("cadre://") || origin.startsWith("exp://")) return true;
  try {
    const host = new URL(origin).hostname;
    return isLoopbackHost(host);
  } catch {
    return false;
  }
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function sessionHeaders(request: Request) {
  const headers = new Headers(request.headers);
  const authz = headers.get("authorization");
  if (authz?.toLowerCase().startsWith("bearer ") && !headers.get("cookie")) {
    headers.set("cookie", `better-auth.session_token=${authz.slice(7).trim()}`);
  }
  return headers;
}

/**
 * An ORPCError is a decision the router made (BAD_REQUEST, UNAUTHORIZED, ...) and reaches the
 * caller intact. Everything else is flattened into an opaque "Internal server error", so
 * unless it is logged here the only record of what actually broke is gone.
 *
 * The cause chain matters as much as the message: undici and most SDKs report a bare
 * "fetch failed" and keep the host and errno one level down.
 */
export function logUnexpectedRpcError(error: unknown, path: readonly string[]): void {
  if (error instanceof ORPCError) return;
  const where = `rpc ${path.join("/")} failed`;
  getLogger().error(where, error);
}
