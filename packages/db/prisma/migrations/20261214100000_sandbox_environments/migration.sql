-- Disposable, forkable environments on the hosted sandbox provider, and the
-- keyed operations that make them. Both go with the agent that owns them.
CREATE TABLE "sandbox_environments" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "providerRef" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "parentId" TEXT,
    "keeps" TEXT,
    "logLines" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reapedAt" TIMESTAMP(3),
    "reapingUntil" TIMESTAMP(3),

    CONSTRAINT "sandbox_environments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sandbox_environments_spaceId_botId_kind_expiresAt_idx" ON "sandbox_environments"("spaceId", "botId", "kind", "expiresAt");

CREATE INDEX "sandbox_environments_reapedAt_expiresAt_idx" ON "sandbox_environments"("reapedAt", "expiresAt");

ALTER TABLE "sandbox_environments" ADD CONSTRAINT "sandbox_environments_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sandbox_environment_operations" (
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sandbox_environment_operations_pkey" PRIMARY KEY ("spaceId","botId","route","key")
);

ALTER TABLE "sandbox_environment_operations" ADD CONSTRAINT "sandbox_environment_operations_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Room held for environments being made, so concurrent creates cannot pass an agent's limit.
CREATE TABLE "sandbox_environment_reservations" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sandbox_environment_reservations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sandbox_environment_reservations_spaceId_botId_expiresAt_idx" ON "sandbox_environment_reservations"("spaceId", "botId", "expiresAt");

ALTER TABLE "sandbox_environment_reservations" ADD CONSTRAINT "sandbox_environment_reservations_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
