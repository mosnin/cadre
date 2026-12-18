-- Agents deleted or revoked in an Admetos org, so a token issued before that cannot provision a bot.
CREATE TABLE "admetos_agent_blocks" (
    "issuer" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "blockedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_agent_blocks_pkey" PRIMARY KEY ("issuer","agentId","orgId")
);
