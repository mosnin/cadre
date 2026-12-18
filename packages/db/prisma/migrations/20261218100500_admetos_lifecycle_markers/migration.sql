-- Agents deleted or revoked in an Admetos org, so a token issued before that cannot provision a bot.
CREATE TABLE "admetos_agent_blocks" (
    "issuer" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_agent_blocks_pkey" PRIMARY KEY ("issuer","agentId","orgId")
);

-- Admetos workspaces that were deleted or removed Cadre, so a sign-in from before that links nothing.
CREATE TABLE "admetos_org_ends" (
    "issuer" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "endedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "admetos_org_ends_pkey" PRIMARY KEY ("issuer","orgId")
);

-- People who deleted their Admetos account, so a sign-in already under way cannot bring their copy back.
CREATE TABLE "admetos_erased_accounts" (
    "providerId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "erasedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_erased_accounts_pkey" PRIMARY KEY ("providerId","accountId")
);
