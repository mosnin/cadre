import type { JobPublisher, JobWorkerHost } from "@cadre/adapter-kit";
import { loadRootEnv } from "@cadre/core/node/load-root-env";

loadRootEnv();

import {
  admetosConnectionsFromEnv,
  ChatSdkMessagingSurface,
  CompanyWorkspaces,
  ComposioConnector,
  ConnectedMemoryProviderResolver,
  companyWorkspaceConfig,
  composioForAccounts,
  createBackgroundJobHandlers,
  createCompanyOsWorkforce,
  createConnectorStack,
  createDurableStorage,
  createJobReconciler,
  createMessagingContextLoader,
  createOperateWork,
  createPostgresReconciliationLeadership,
  createRunExecutor,
  createRunSandbox,
  createRunSecretWriter,
  createWebProvider,
  EncryptedSecretStore,
  ExpoPushProvider,
  flyOptions,
  GraphileJobPublisher,
  GraphileJobWorkerHost,
  InMemoryJobQueue,
  InstalledConnectorProvider,
  isComposioEnabled,
  isMessagingSurfaceEnabled,
  isPipedreamEnabled,
  McpConnector,
  McpOAuthBroker,
  messagingEnvFromProcess,
  messagingPlatformsFromEnv,
  modalOptions,
  operateCredentialFrom,
  PiAgentRuntime,
  PipedreamConnector,
  PostgresRealtimeFanout,
  pipedreamConfigFromEnv,
  resolveDeploymentModel,
  resolveSandboxProvider,
  ScriptedAgentRuntime,
  SpaceMemoryProviderResolver,
  startAdmetosEventPublishing,
  WorkspaceIntegrations,
  workspaceProviderOverridesFromEnv,
} from "@cadre/adapters";
import { companyOsOAuthFromEnv, createAuth, createCompanyOsCredential } from "@cadre/auth";
import { resolveAuthSecret, resolveEncryptionKey, resolveSupervisorToken } from "@cadre/core";
import { createDb, createThreadEvents } from "@cadre/db";
import { SERVICE_NAMES } from "@cadre/logging";
import { createRootLogger } from "@cadre/logging/axiom";
import { MarkdownMemoryStore } from "@cadre/memory";
import { createWorkerIdentity } from "./worker-identity.js";

const logger = createRootLogger(SERVICE_NAMES.worker);

async function main() {
  const identity = createWorkerIdentity(process.env.GIT_SHA ?? process.env.CADRE_GIT_SHA);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  const { prisma, pool } = createDb(databaseUrl);
  const realtime = new PostgresRealtimeFanout({
    connectionString: process.env.REALTIME_DATABASE_URL ?? databaseUrl,
    publisher: pool,
  });
  const secrets = new EncryptedSecretStore(resolveEncryptionKey(process.env));
  const events = createThreadEvents(prisma, realtime, {
    runSecretWriter: createRunSecretWriter(secrets),
  });
  const runtime =
    process.env.AGENT_RUNTIME === "scripted" ? new ScriptedAgentRuntime() : new PiAgentRuntime();
  const dataDir = process.env.DATA_DIR ?? "./data";
  // Same resolver the API uses, so both processes agree on provider, model and key.
  const { key: deploymentModelKey } = resolveDeploymentModel();
  const sandboxProvider = resolveSandboxProvider(process.env);
  const sandbox = createRunSandbox(sandboxProvider, {
    supervisorUrl: process.env.SANDBOX_SUPERVISOR_URL ?? "http://127.0.0.1:7091",
    supervisorToken: sandboxProvider === "docker" ? resolveSupervisorToken(process.env) : undefined,
    modal: modalOptions(),
    fly: flyOptions(),
    e2bApiKey: process.env.E2B_API_KEY,
    daytonaApiKey: process.env.DAYTONA_API_KEY,
    daytonaApiUrl: process.env.DAYTONA_API_URL,
    daytonaTarget: process.env.DAYTONA_TARGET,
    boxApiKey: process.env.BOX_API_KEY,
    boxApiUrl: process.env.BOX_API_URL ?? process.env.BOX_BASE_URL,
    dataDir,
    prisma,
  });
  const mcpOAuth = new McpOAuthBroker(prisma, secrets);
  const workspaceConfig = companyWorkspaceConfig();
  const companyWorkspaces =
    workspaceConfig && pool
      ? new CompanyWorkspaces({
          prisma,
          pool,
          secrets,
          config: workspaceConfig,
          webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
        })
      : undefined;
  const workspaceIntegrations = pool
    ? new WorkspaceIntegrations({
        prisma,
        pool,
        secrets,
        webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
        providers: workspaceProviderOverridesFromEnv(process.env),
      })
    : undefined;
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
      stdioEnabled: process.env.MCP_STDIO_ENABLED === "true",
      allowedCommands: (process.env.MCP_STDIO_ALLOWED_COMMANDS ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    },
    mcpOAuth,
  );
  const pipedreamConfig = pipedreamConfigFromEnv({
    pipedreamClientId: process.env.PIPEDREAM_CLIENT_ID,
    pipedreamClientSecret: process.env.PIPEDREAM_CLIENT_SECRET,
    pipedreamProjectId: process.env.PIPEDREAM_PROJECT_ID,
    pipedreamEnvironment: process.env.PIPEDREAM_ENVIRONMENT,
    encryptionKey: resolveEncryptionKey(process.env),
  });
  const pipedream = isPipedreamEnabled(pipedreamConfig)
    ? new PipedreamConnector(pipedreamConfig)
    : undefined;
  const messagingPlatforms = messagingPlatformsFromEnv(messagingEnvFromProcess(process.env));
  const messaging = isMessagingSurfaceEnabled(messagingPlatforms, {
    deploymentModelKey,
    openSignup: process.env.MESSAGING_OPEN_SIGNUP === "true",
  })
    ? new ChatSdkMessagingSurface(messagingPlatforms)
    : undefined;
  // Organizations linked to an Admetos org connect apps once, in their Admetos account; Composio stays for the rest.
  const admetosConnections = admetosConnectionsFromEnv(prisma);
  const stack = createConnectorStack(
    false,
    composioForAccounts(
      isComposioEnabled(process.env.COMPOSIO_API_KEY) ? new ComposioConnector() : undefined,
      admetosConnections,
    ),
    [
      new InstalledConnectorProvider(prisma, secrets),
      ...(admetosConnections ? [admetosConnections.connector] : []),
      ...(pipedream ? [pipedream] : []),
      mcp,
    ],
  );
  const connector = stack.destination;
  await connector.start();
  const localMemoryProviders = new SpaceMemoryProviderResolver(prisma, secrets);
  const memoryProviders = new ConnectedMemoryProviderResolver(
    localMemoryProviders,
    workspaceIntegrations,
  );
  const { home, artifacts } = createDurableStorage(dataDir);
  const inMemoryJobs = process.env.WAKEUP_DRIVER === "memory" ? new InMemoryJobQueue() : undefined;
  const jobs: JobPublisher = inMemoryJobs ?? new GraphileJobPublisher(databaseUrl);
  const jobHost: JobWorkerHost = inMemoryJobs ?? new GraphileJobWorkerHost(databaseUrl);
  const executor = createRunExecutor({
    prisma,
    runtime,
    sandbox,
    memory: new MarkdownMemoryStore(prisma),
    memoryProviders,
    home,
    artifacts,
    connector: stack.connector,
    connectors: stack.connector,
    listConnectedPluginSlugs: stack.composio?.listConnectedSlugs.bind(stack.composio),
    secrets: [deploymentModelKey ?? "", process.env.COMPOSIO_API_KEY ?? ""].filter(Boolean),
    secretStore: secrets,
    deploymentModelKey,
    dataDir,
    notifications: new ExpoPushProvider(dataDir),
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
    workerId: identity.id,
    runtime,
    secretStore: secrets,
    memoryProviders,
    deploymentModelKey,
    messaging,
  });
  await jobHost.start(jobHandlers);
  const reconciler = createJobReconciler({
    prisma,
    jobs,
    events,
    leadership: createPostgresReconciliationLeadership(pool),
    notifications: new ExpoPushProvider(dataDir),
  });
  reconciler.start();
  const admetosEvents = startAdmetosEventPublishing(prisma, { drain: true });
  const companyOsOAuth = companyOsOAuthFromEnv();
  const oauthCredential = companyOsOAuth
    ? createCompanyOsCredential(
        createAuth(prisma, {
          companyOsOAuth,
          secret: resolveAuthSecret(process.env),
          baseURL: process.env.BETTER_AUTH_URL ?? process.env.WEB_ORIGIN ?? "http://localhost:5173",
          webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:5173",
          signupsEnabled: process.env.SIGNUPS_ENABLED,
          signupAllowlist: process.env.SIGNUP_ALLOWLIST,
        }),
        companyOsOAuth,
        pool,
      )
    : undefined;
  const workforce = createCompanyOsWorkforce({
    prisma,
    pool,
    secrets,
    events,
    jobs,
    oauthCredential,
  });
  workforce.start();
  const operateWork =
    workspaceIntegrations && pool
      ? createOperateWork({
          prisma,
          pool,
          events,
          jobs,
          credential: operateCredentialFrom(workspaceIntegrations),
        })
      : undefined;
  operateWork?.start();

  let storedFlushing = false;
  const storedSyncTimer = setInterval(() => {
    if (storedFlushing || !workspaceIntegrations) return;
    storedFlushing = true;
    void (async () => {
      for (let i = 0; i < 20; i++) if (!(await workspaceIntegrations.flushStoredMemory())) break;
    })()
      .catch(() => logger.warn("stored_memory.retry_failed"))
      .finally(() => {
        storedFlushing = false;
      });
  }, 60_000);
  storedSyncTimer.unref();
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(storedSyncTimer);
    admetosEvents?.stop();
    try {
      await workforce.stop();
      await operateWork?.stop();
      await reconciler.stop();
      // Active runs checkpoint and requeue instead of being killed mid-task by the deploy.
      await executor.stopAll();
      await jobHost.stop();
      await jobs.close();
      await realtime.close();
      await connector.stop();
      await mcp.close();
      await prisma.$disconnect().catch(() => undefined);
      await pool.end().catch(() => undefined);
    } finally {
      await logger.flush({ timeoutMs: 2_000 });
    }
  };
  process.once("SIGTERM", () => void stop());
  process.once("SIGINT", () => void stop());

  logger.info("worker ready", {
    "worker.id": identity.id,
    "deployment.revision": identity.revision,
  });
}

main().catch(async (error) => {
  logger.error("worker startup failed", error);
  await logger.flush({ timeoutMs: 2_000 });
  process.exit(1);
});
