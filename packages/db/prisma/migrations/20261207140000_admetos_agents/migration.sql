-- Admetos agents in Cadre: a bot can be an outside agent's profile, keyed by
-- its issuer and agent id, and paused by that agent's authority. Organizations
-- record the signing-in owner's role, and the event bus's subscriptions and
-- applied deliveries are kept.
ALTER TABLE "organization" ADD COLUMN "admetosOrgRole" TEXT;
CREATE INDEX "organization_admetosIssuer_admetosOrgId_idx" ON "organization"("admetosIssuer", "admetosOrgId");

ALTER TABLE "bots" ADD COLUMN "admetosIssuer" TEXT;
ALTER TABLE "bots" ADD COLUMN "admetosAgentId" TEXT;
ALTER TABLE "bots" ADD COLUMN "admetosPausedAt" TIMESTAMP(3);
ALTER TABLE "bots" ADD COLUMN "admetosPauseReason" TEXT;
CREATE UNIQUE INDEX "bots_admetosIssuer_admetosAgentId_key" ON "bots"("admetosIssuer", "admetosAgentId");

CREATE TABLE "admetos_subscriptions" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "filter" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "sealedSecret" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_subscriptions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "admetos_subscriptions_orgId_idx" ON "admetos_subscriptions"("orgId");

CREATE TABLE "admetos_inbound_events" (
    "orgId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_inbound_events_pkey" PRIMARY KEY ("orgId", "eventId")
);
CREATE INDEX "admetos_inbound_events_receivedAt_idx" ON "admetos_inbound_events"("receivedAt");
