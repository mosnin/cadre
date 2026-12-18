import type { TransactionalEmail, TransactionalEmailProvider } from "@cadre/adapter-kit";
import { emailAllowed, parseAllowlist, signupPolicyFromEnv } from "@cadre/core";
import {
  admitAccountSignIn,
  admitMembershipChange,
  admitOrgSignIn,
  bootstrapUserSpace,
  type PrismaClient,
  personalOrganizationSlug,
} from "@cadre/db";
import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { bearer, genericOAuth, organization } from "better-auth/plugins";
import {
  ADMETOS_PROVIDER_ID,
  ADMETOS_SCOPES,
  type AdmetosOAuthConfig,
  admetosDiscoveryUrl,
  admetosIdentity,
  admetosSubject,
} from "./admetos.js";
import {
  admetosBackchannelLogout,
  admetosIssuedAt,
  admetosKeyTrusted,
  admetosOrgId,
  admetosOrgMembershipVersion,
  admetosOrgRole,
  admetosPostLogoutRedirectURI,
  admetosSid,
} from "./admetos-logout.js";
import { type CompanyOsOAuthConfig, companyOsIdentity, companyOsSubject } from "./company-os.js";

export {
  ADMETOS_APP_ID,
  ADMETOS_PROVIDER_ID,
  ADMETOS_SCOPES,
  type AdmetosOAuthConfig,
  admetosIdentity,
  admetosOAuthFromEnv,
  admetosSubject,
} from "./admetos.js";
export {
  ADMETOS_BACKCHANNEL_LOGOUT_PATH,
  admetosBackchannelLogoutURI,
  admetosPostLogoutRedirectURI,
} from "./admetos-logout.js";
export {
  ADMETOS_APP_AUDIENCE,
  ADMETOS_READ_SCOPE,
  ADMETOS_WRITE_SCOPE,
  admetosAccess,
  createAdmetosTokenVerifier,
  looksLikeJwt,
} from "./admetos-token.js";

export {
  companyOsIdentity,
  companyOsOAuthFromEnv,
  companyOsSubject,
  createCompanyOsCredential,
} from "./company-os.js";

export interface AuthEnv {
  companyOsOAuth?: CompanyOsOAuthConfig;
  /** Sign in with Admetos. Mutually exclusive with companyOsOAuth. */
  admetosOAuth?: AdmetosOAuthConfig;
  secret: string;
  baseURL: string;
  webOrigin: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  extraOrigins?: string[];
  email?: TransactionalEmailProvider;
  onEmailError?: (error: unknown) => void;
  onLogoutError?: (error: unknown) => void;
  beforeDeleteUser?: (userId: string) => Promise<void>;
}

export async function resolveSignupPolicy(
  prisma: Pick<PrismaClient, "deploymentSettings">,
  env: Pick<AuthEnv, "signupsEnabled" | "signupAllowlist">,
): Promise<{ enabled: boolean; allowlist: string[] }> {
  const settings = await prisma.deploymentSettings.findUnique({
    where: { id: "default" },
    select: { signupsEnabled: true, signupAllowlist: true, signupPolicyInitialized: true },
  });
  if (settings?.signupPolicyInitialized) {
    return {
      enabled: settings.signupsEnabled,
      allowlist: parseAllowlist(settings.signupAllowlist),
    };
  }
  return signupPolicyFromEnv(env);
}

export function createAuth(prisma: PrismaClient, env: AuthEnv) {
  if (env.companyOsOAuth && env.admetosOAuth) throw new Error("Choose one hosted sign-in provider");
  // A hosted provider owns identity: local passwords are off and only verified emails register.
  const hosted = Boolean(env.companyOsOAuth || env.admetosOAuth);
  const hostedProviderId = env.admetosOAuth ? ADMETOS_PROVIDER_ID : "company-os";
  return betterAuth({
    appName: "Cadre",
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        allowDifferentEmails: false,
        // Hosted identity is verified by the provider. Before linking, retire the
        // old local credential and every existing session to prevent pre-hijacking.
        requireLocalEmailVerified: !hosted,
      },
    },
    session: {
      // Set only at an Admetos sign-in, read only by back-channel logout.
      additionalFields: {
        admetosSid: { type: "string", required: false, input: false, returned: false },
      },
    },
    secret: env.secret,
    baseURL: env.baseURL,
    trustedOrigins: [env.webOrigin, env.baseURL, ...(env.extraOrigins ?? [])],
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    emailAndPassword: {
      enabled: !hosted,
      // Signup policy is mutable deployment state, so the request hook below
      // enforces it instead of freezing an environment value at process start.
      disableSignUp: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: env.email
        ? async ({ user, url }) => {
            // Keep the response timing generic. Production providers track and retry the promise,
            // while the composition root drains accepted delivery during graceful shutdown.
            void env.email
              ?.send(passwordResetEmail(user, url))
              .catch((error) => env.onEmailError?.(error));
          }
        : undefined,
    },
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          await env.beforeDeleteUser?.(user.id);
          const memberships = await prisma.member.findMany({
            where: { userId: user.id },
            select: {
              organizationId: true,
              organization: { select: { members: { select: { userId: true } } } },
            },
          });
          const personalOrganizationIds = memberships
            .filter(({ organization }) =>
              organization.members.every((member) => member.userId === user.id),
            )
            .map(({ organizationId }) => organizationId);

          await prisma.$transaction([
            prisma.deploymentSettings.updateMany({
              where: { ownerUserId: user.id },
              data: { ownerUserId: null },
            }),
            // Messaging identities are deliberately FK-free, so clear them
            // here or the unique address would point at a deleted bot forever.
            prisma.messagingIdentity.deleteMany({
              where: { userId: user.id },
            }),
            prisma.organization.deleteMany({
              where: { id: { in: personalOrganizationIds } },
            }),
          ]);
        },
      },
    },
    plugins: [
      ...(env.companyOsOAuth
        ? [
            genericOAuth({
              config: [
                {
                  providerId: "company-os",
                  clientId: env.companyOsOAuth.clientId,
                  clientSecret: env.companyOsOAuth.clientSecret,
                  authorizationUrl: `${env.companyOsOAuth.origin}/oauth/authorize`,
                  tokenUrl: `${env.companyOsOAuth.origin}/api/oauth/token`,
                  redirectURI: hostedCallbackURL(env.baseURL, "company-os"),
                  accountSubject: ({ profile }) => String(profile.id),
                  pkce: true,
                  authentication: "post",
                  scopes: ["context:read", "context:write", "branch:create"],
                  authorizationUrlParams: { resource: `${env.companyOsOAuth.origin}/api/mcp` },
                  tokenUrlParams: { resource: `${env.companyOsOAuth.origin}/api/mcp` },
                  getUserInfo: async (tokens) => {
                    if (!tokens.accessToken) return null;
                    const identity = await companyOsIdentity(
                      env.companyOsOAuth!,
                      tokens.accessToken,
                    );
                    return {
                      id: companyOsSubject(env.companyOsOAuth!, identity.sub),
                      name: identity.name,
                      email: identity.email.toLowerCase(),
                      emailVerified: true,
                    };
                  },
                },
              ],
            }),
          ]
        : []),
      ...(env.admetosOAuth
        ? [
            genericOAuth({
              config: [
                {
                  providerId: ADMETOS_PROVIDER_ID,
                  clientId: env.admetosOAuth.clientId,
                  clientSecret: env.admetosOAuth.clientSecret,
                  discoveryUrl: admetosDiscoveryUrl(env.admetosOAuth),
                  redirectURI: hostedCallbackURL(env.baseURL, ADMETOS_PROVIDER_ID),
                  accountSubject: ({ profile }) => String(profile.id),
                  pkce: true,
                  authentication: "post",
                  scopes: ADMETOS_SCOPES,
                  // Signing out of Cadre continues to the issuer's end_session_endpoint, if it has one.
                  postLogoutRedirectURI: admetosPostLogoutRedirectURI(env.webOrigin),
                  getUserInfo: async (tokens) => {
                    if (!tokens.accessToken) return null;
                    const identity = await admetosIdentity(env.admetosOAuth!, tokens.accessToken);
                    return {
                      id: admetosSubject(env.admetosOAuth!, identity.sub),
                      // A verified id_token must name the same subject as userinfo.
                      sub: identity.sub,
                      name: identity.name,
                      email: identity.email.toLowerCase(),
                      emailVerified: true,
                    };
                  },
                },
              ],
            }),
          ]
        : []),
      ...(env.companyOsOAuth
        ? [hostedCallback("company-os", env.companyOsOAuth.origin, env.webOrigin)]
        : []),
      ...(env.admetosOAuth
        ? [
            hostedCallback(ADMETOS_PROVIDER_ID, env.admetosOAuth.issuer, env.webOrigin),
            admetosBackchannelLogout(prisma, env.admetosOAuth, env.onLogoutError),
          ]
        : []),
      bearer(),
      organization({
        allowUserToCreateOrganization: false,
        creatorRole: "owner",
      }),
    ],
    hooks: {
      before: async (ctx) => {
        const path = String((ctx as { path?: string }).path ?? "");
        if (hosted && ctx.body && typeof ctx.body === "object") {
          for (const field of ["callbackURL", "errorCallbackURL", "newUserCallbackURL"] as const) {
            const value = (ctx.body as Record<string, unknown>)[field];
            if (value === undefined) continue;
            let allowed = false;
            if (typeof value === "string" && !/[\\\r\n]/.test(value)) {
              try {
                const target = new URL(value, env.webOrigin);
                allowed =
                  target.origin === new URL(env.webOrigin).origin &&
                  /^\/(?:app(?:\/|$)|login$|sign-in$|onboarding$)/.test(target.pathname);
              } catch {
                /* Refuse malformed redirect targets. */
              }
            }
            if (!allowed)
              throw new APIError("FORBIDDEN", { message: "Invalid sign-in destination" });
          }
        }
        if (!path.includes("sign-up")) return;
        const policy = await resolveSignupPolicy(prisma, env);
        if (!policy.enabled) {
          throw new APIError("BAD_REQUEST", { message: "Registration is closed" });
        }
        const email =
          typeof ctx.body === "object" && ctx.body && "email" in ctx.body
            ? String((ctx.body as { email?: string }).email ?? "")
            : "";
        if (email && !emailAllowed(email, policy.allowlist)) {
          throw new APIError("BAD_REQUEST", { message: "Email is not allowed to register" });
        }
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            const admetosCallback = Boolean(
              env.admetosOAuth &&
                ctx?.path?.startsWith("/callback/") &&
                ctx.params?.id === ADMETOS_PROVIDER_ID,
            );
            // The callback stored this sign-in's verified ID token just before opening the session.
            const account = admetosCallback
              ? await prisma.account.findFirst({
                  where: { userId: session.userId, providerId: ADMETOS_PROVIDER_ID },
                  select: { idToken: true, accountId: true },
                })
              : null;
            // A callback that finished after the person was erased has just written fresh
            // tokens onto the emptied link. Erase them before refusing, whatever else holds.
            if (
              account &&
              !(await prisma.$transaction((tx) =>
                admitAccountSignIn(tx, {
                  providerId: ADMETOS_PROVIDER_ID,
                  accountId: account.accountId,
                }),
              ))
            )
              throw new APIError("FORBIDDEN", { message: "This account is suspended." });
            const user = await prisma.user.findUnique({
              where: { id: session.userId },
              select: { suspendedAt: true },
            });
            if (!user || user.suspendedAt)
              throw new APIError("FORBIDDEN", { message: "This account is suspended." });
            if (env.admetosOAuth && admetosCallback) {
              // An ID token signed by a key Accounts retired opens nothing.
              if (!(await admetosKeyTrusted(prisma, env.admetosOAuth, account?.idToken)))
                throw new APIError("FORBIDDEN", { message: "Sign in again." });
              // Link the account's personal organization to the Admetos org this sign-in chose,
              // so its events publish there when the event bus is configured.
              const orgId = admetosOrgId(account?.idToken);
              const issuer = env.admetosOAuth.issuer;
              const admitted = await prisma.$transaction(async (tx) => {
                // A person Admetos erased opens nothing; a copy this sign-in made is erased.
                if (
                  account &&
                  !(await admitAccountSignIn(tx, {
                    providerId: ADMETOS_PROVIDER_ID,
                    accountId: account.accountId,
                  }))
                )
                  return "erased";
                // A token issued before the org was deleted or removed Cadre links nothing.
                if (
                  orgId &&
                  !(await admitOrgSignIn(tx, { issuer, orgId }, admetosIssuedAt(account?.idToken)))
                )
                  return false;
                // A token issued before the newest membership change Cadre applied
                // (a removal, a demotion) links nothing and opens no session.
                if (
                  orgId &&
                  account &&
                  !(await admitMembershipChange(
                    tx,
                    { issuer, orgId, accountId: account.accountId },
                    admetosOrgMembershipVersion(account.idToken),
                  ))
                )
                  return false;
                await tx.organization.updateMany({
                  where: {
                    slug: personalOrganizationSlug(session.userId),
                    members: { some: { userId: session.userId, role: "owner" } },
                  },
                  data: {
                    admetosIssuer: orgId ? issuer : null,
                    admetosOrgId: orgId,
                    // An org's outside agents land with an owner who signed in (admetos-agents.ts).
                    admetosOrgRole: orgId ? admetosOrgRole(account?.idToken) : null,
                  },
                });
                return true;
              });
              if (admitted === "erased")
                throw new APIError("FORBIDDEN", { message: "This account is suspended." });
              if (!admitted)
                throw new APIError("FORBIDDEN", {
                  message: "Your organization membership changed. Sign in again.",
                });
              return { data: { ...session, admetosSid: admetosSid(account?.idToken) } };
            }
            return { data: session };
          },
        },
      },
      account: {
        create: {
          before: async (account) => {
            if (hosted && account.providerId === hostedProviderId) {
              await prisma.$transaction([
                prisma.session.deleteMany({ where: { userId: account.userId } }),
                prisma.account.deleteMany({
                  where: { userId: account.userId, providerId: "credential" },
                }),
              ]);
            }
            return { data: account };
          },
        },
      },
      user: {
        create: {
          before: async (user) => {
            if (
              hosted &&
              (!user.emailVerified ||
                !emailAllowed(user.email, parseAllowlist(env.signupAllowlist)))
            ) {
              throw new APIError("FORBIDDEN", {
                message: "This account is not allowed to register",
              });
            }
            return { data: user };
          },
          after: async (user) => {
            await bootstrapUserSpace(prisma, user, env);
          },
        },
      },
    },
  });
}

/**
 * Identity providers keep the redirect URI they registered before Better Auth
 * moved generic providers onto its core `/callback/:id` route.
 */
export function hostedCallbackURL(baseURL: string, providerId: string) {
  return new URL(`/api/auth/oauth2/callback/${providerId}`, baseURL).href;
}

/**
 * Routes the registered callback to Better Auth and requires the RFC 9207 `iss`
 * parameter to name the pinned issuer before any state is read or code is
 * exchanged. Better Auth only compares `iss` when it is present and only knows
 * an issuer from discovery, which Company OS does not publish.
 */
function hostedCallback(providerId: string, issuer: string, webOrigin: string): BetterAuthPlugin {
  const callbackPath = new RegExp(`^/api/auth/(?:oauth2/)?callback/${providerId}/?$`);
  return {
    id: `hosted-callback-${providerId}`,
    onRequest: async (request) => {
      const url = new URL(request.url);
      if (!callbackPath.test(url.pathname)) return;
      if (request.method === "GET" && url.searchParams.get("iss") !== issuer) {
        const failure = new URL("/login", webOrigin);
        failure.searchParams.set("error", "oauth");
        return { response: Response.redirect(failure.href, 302) };
      }
      url.pathname = `/api/auth/callback/${providerId}`;
      return { request: new Request(url, request) };
    },
  };
}

export function passwordResetEmail(
  user: { id: string; email: string; name: string },
  resetUrl: string,
): TransactionalEmail {
  const name = user.name.trim() || "there";
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(resetUrl);
  return {
    to: user.email,
    subject: "Reset your Cadre password",
    text: [
      `Hi ${name},`,
      "",
      "Reset your Cadre password using this link:",
      resetUrl,
      "",
      "This link expires in one hour. If you did not request this, you can ignore this email.",
    ].join("\n"),
    html: `<p>Hi ${safeName},</p><p>Reset your Cadre password:</p><p><a href="${safeUrl}">Reset password</a></p><p>This link expires in one hour. If you did not request this, you can ignore this email.</p>`,
  };
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
}

export type Auth = ReturnType<typeof createAuth>;

export const blockedAuthPaths = [
  "/organization/create",
  "/organization/invite",
  "/organization/accept-invitation",
  "/organization/reject-invitation",
  "/organization/remove-member",
  "/organization/update-member-role",
];
