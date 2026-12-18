import { resolveDeploymentModel, resolveSandboxProvider } from "@cadre/adapters";
import {
  resolveAuthSecret,
  resolveEncryptionKey,
  resolveScreenProxySecret,
  resolveSupervisorToken,
} from "@cadre/core";
import { type ClientAddressSource, parseClientAddressSource } from "./credential-failures.js";

export { resolveSandboxProvider } from "@cadre/adapters";

export interface AppEnv {
  adminEmails: string;
  adminBootstrapTokenHash?: string;
  stripeSecretKey?: string;
  nodeEnv: string;
  databaseUrl: string;
  realtimeDatabaseUrl: string;
  authSecret: string;
  authUrl: string;
  webOrigin: string;
  apiUrl: string;
  apiHost: string;
  /** Where a request's client address is read from (CADRE_CLIENT_ADDRESS); one proxy when unset. */
  clientAddress?: ClientAddressSource;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  encryptionKey: string;
  dataDir: string;
  sandboxSupervisorUrl: string;
  sandboxSupervisorToken: string | undefined;
  screenProxySecret: string;
  screenGatewayOrigin?: string;
  sandboxProvider: string;
  agentRuntime: string;
  deploymentModelKey: string | undefined;
  e2bApiKey: string | undefined;
  /** Who runs `/rpc/environments/*`: e2b, vercel, fake (not in production) or none. */
  environmentProvider: "e2b" | "vercel" | "fake" | "none";
  /** Image reference (`ref@sha256:<hex>`) to the E2B template built from it. */
  environmentE2bTemplates: Record<string, string>;
  vercelCredentials: { token: string; teamId: string; projectId: string } | undefined;
  daytonaApiKey: string | undefined;
  daytonaApiUrl: string | undefined;
  daytonaTarget: string | undefined;
  boxApiKey: string | undefined;
  boxApiUrl: string | undefined;
  deploymentVoiceKey?: string;
  composioApiKey: string | undefined;
  pipedreamClientId: string | undefined;
  pipedreamClientSecret: string | undefined;
  pipedreamProjectId: string | undefined;
  pipedreamEnvironment: "development" | "production";
  sendblueApiKeyId: string | undefined;
  sendblueApiSecret: string | undefined;
  sendblueSigningSecret: string | undefined;
  sendbluePhoneNumber: string | undefined;
  smtpUrl: string | undefined;
  emailFrom: string | undefined;
  emailEmulator: boolean;
  slackBotToken: string | undefined;
  slackSigningSecret: string | undefined;
  whatsappAccessToken: string | undefined;
  whatsappPhoneNumberId: string | undefined;
  whatsappAppSecret: string | undefined;
  whatsappVerifyToken: string | undefined;
  telegramBotToken: string | undefined;
  telegramWebhookSecret: string | undefined;
  /** Unknown chat senders auto-provision their own accounts when true. */
  messagingOpenSignup: boolean;
  defaultProvider: string;
  defaultModel: string;
  wakeupDriver: string;
  mcpStdioEnabled: boolean;
  mcpStdioAllowedCommands: string[];
  port: number;
  gitSha: string | undefined;
  /** Private Compose control-network URL for the opt-in updater sidecar. */
  updaterUrl: string | undefined;
  /** Bearer shared with the updater; never sent to the browser. */
  updaterToken: string | undefined;
  /** Current application image tag; used for compose manual-upgrade command selection. */
  imageTag: string | undefined;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const authSecret = resolveAuthSecret(source);
  const sandboxProvider = resolveSandboxProvider(source);
  const deploymentModel = resolveDeploymentModel(source);
  const updaterUrl = optional(source.CADRE_UPDATER_URL);
  const updaterToken = optional(source.CADRE_UPDATER_TOKEN);
  const environments = environmentProvider(source);
  return {
    adminEmails: source.CADRE_ADMIN_EMAILS ?? "",
    adminBootstrapTokenHash: optional(source.CADRE_ADMIN_BOOTSTRAP_TOKEN_HASH),
    stripeSecretKey: optional(source.STRIPE_SECRET_KEY),
    nodeEnv: source.NODE_ENV ?? "",
    databaseUrl: required(source, "DATABASE_URL"),
    realtimeDatabaseUrl: source.REALTIME_DATABASE_URL ?? required(source, "DATABASE_URL"),
    authSecret,
    authUrl: source.BETTER_AUTH_URL ?? source.WEB_ORIGIN ?? "http://127.0.0.1:5173",
    webOrigin: source.WEB_ORIGIN ?? "http://127.0.0.1:5173",
    apiUrl: source.API_URL ?? "http://127.0.0.1:3100",
    apiHost: source.API_HOST ?? "127.0.0.1",
    clientAddress: parseClientAddressSource(source.CADRE_CLIENT_ADDRESS),
    signupsEnabled: source.SIGNUPS_ENABLED,
    signupAllowlist: source.SIGNUP_ALLOWLIST,
    encryptionKey: resolveEncryptionKey(source),
    dataDir: source.DATA_DIR ?? "./data",
    sandboxSupervisorUrl: source.SANDBOX_SUPERVISOR_URL ?? "http://127.0.0.1:7091",
    sandboxSupervisorToken:
      sandboxProvider === "docker" ? resolveSupervisorToken(source) : undefined,
    screenProxySecret: resolveScreenProxySecret(source),
    screenGatewayOrigin: optional(source.SCREEN_GATEWAY_ORIGIN),
    sandboxProvider,
    agentRuntime: source.AGENT_RUNTIME ?? "pi",
    // Provider, model and key resolve together: see resolveDeploymentModel.
    deploymentModelKey: deploymentModel.key,
    e2bApiKey: source.E2B_API_KEY,
    environmentProvider: environments,
    // Each provider's settings are read only when it is the one chosen: Vercel
    // sets VERCEL_* on every deployment, whatever runs environments.
    environmentE2bTemplates:
      environments === "e2b" ? environmentTemplates(source.CADRE_ENVIRONMENT_E2B_TEMPLATES) : {},
    vercelCredentials: environments === "vercel" ? vercelCredentials(source) : undefined,
    daytonaApiKey: source.DAYTONA_API_KEY,
    daytonaApiUrl: source.DAYTONA_API_URL,
    daytonaTarget: source.DAYTONA_TARGET,
    boxApiKey: source.BOX_API_KEY,
    boxApiUrl: source.BOX_API_URL ?? source.BOX_BASE_URL,
    deploymentVoiceKey: source.OPENAI_VOICE_API_KEY || source.OPENAI_API_KEY,
    composioApiKey: source.COMPOSIO_API_KEY,
    pipedreamClientId: optional(source.PIPEDREAM_CLIENT_ID),
    pipedreamClientSecret: optional(source.PIPEDREAM_CLIENT_SECRET),
    pipedreamProjectId: optional(source.PIPEDREAM_PROJECT_ID),
    pipedreamEnvironment:
      source.PIPEDREAM_ENVIRONMENT === "production" ? "production" : "development",
    sendblueApiKeyId: optional(source.SENDBLUE_API_KEY_ID),
    sendblueApiSecret: optional(source.SENDBLUE_API_SECRET),
    sendblueSigningSecret: optional(source.SENDBLUE_SIGNING_SECRET),
    sendbluePhoneNumber: optional(source.SENDBLUE_PHONE_NUMBER),
    smtpUrl: optional(source.SMTP_URL),
    emailFrom: optional(source.EMAIL_FROM),
    emailEmulator: source.EMAIL_EMULATOR === "true" && source.NODE_ENV !== "production",
    slackBotToken: optional(source.SLACK_BOT_TOKEN),
    slackSigningSecret: optional(source.SLACK_SIGNING_SECRET),
    whatsappAccessToken: optional(source.WHATSAPP_ACCESS_TOKEN),
    whatsappPhoneNumberId: optional(source.WHATSAPP_PHONE_NUMBER_ID),
    whatsappAppSecret: optional(source.WHATSAPP_APP_SECRET),
    whatsappVerifyToken: optional(source.WHATSAPP_VERIFY_TOKEN),
    telegramBotToken: optional(source.TELEGRAM_BOT_TOKEN),
    telegramWebhookSecret: optional(source.TELEGRAM_WEBHOOK_SECRET_TOKEN),
    messagingOpenSignup: source.MESSAGING_OPEN_SIGNUP === "true",
    defaultProvider: deploymentModel.provider,
    defaultModel: deploymentModel.model,
    wakeupDriver: source.WAKEUP_DRIVER ?? "graphile",
    mcpStdioEnabled: source.MCP_STDIO_ENABLED === "true",
    mcpStdioAllowedCommands: (source.MCP_STDIO_ALLOWED_COMMANDS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    port: Number(source.API_PORT ?? 3100),
    gitSha: optional(source.GIT_SHA) ?? optional(source.CADRE_GIT_SHA),
    updaterUrl,
    updaterToken,
    imageTag: optional(source.CADRE_IMAGE_TAG),
  };
}

function environmentProvider(source: NodeJS.ProcessEnv): AppEnv["environmentProvider"] {
  const value = optional(source.CADRE_ENVIRONMENT_PROVIDER) ?? "none";
  if (value !== "e2b" && value !== "vercel" && value !== "fake" && value !== "none")
    throw new Error("CADRE_ENVIRONMENT_PROVIDER must be e2b, vercel, fake or none");
  if (value === "fake" && source.NODE_ENV === "production")
    throw new Error("CADRE_ENVIRONMENT_PROVIDER=fake is for development and tests");
  if (value === "e2b" && !optional(source.E2B_API_KEY))
    throw new Error("CADRE_ENVIRONMENT_PROVIDER=e2b needs E2B_API_KEY");
  return value;
}

function environmentTemplates(value: string | undefined): Record<string, string> {
  if (!optional(value)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value!);
  } catch {
    throw new Error("CADRE_ENVIRONMENT_E2B_TEMPLATES must be a JSON object");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("CADRE_ENVIRONMENT_E2B_TEMPLATES must be a JSON object");
  const templates: Record<string, string> = {};
  for (const [image, template] of Object.entries(parsed)) {
    if (!/@sha256:[0-9a-f]{64}$/.test(image) || typeof template !== "string" || !template)
      throw new Error("CADRE_ENVIRONMENT_E2B_TEMPLATES maps ref@sha256:<hex> to a template id");
    templates[image] = template;
  }
  return templates;
}

/**
 * Explicit credentials when VERCEL_TOKEN is set, or none, and the SDK reads the
 * deployment's OIDC token. Vercel sets VERCEL_PROJECT_ID on its deployments, so
 * an id without a token is not a half-written explicit configuration.
 */
function vercelCredentials(source: NodeJS.ProcessEnv): AppEnv["vercelCredentials"] {
  const token = optional(source.VERCEL_TOKEN);
  if (!token) return undefined;
  const teamId = optional(source.VERCEL_TEAM_ID);
  const projectId = optional(source.VERCEL_PROJECT_ID);
  if (!teamId || !projectId)
    throw new Error("VERCEL_TOKEN needs VERCEL_TEAM_ID and VERCEL_PROJECT_ID");
  return { token, teamId, projectId };
}

function required(source: NodeJS.ProcessEnv, key: string): string {
  const value = source[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
}

function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}
