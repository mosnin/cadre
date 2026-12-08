-- Publishing to the Admetos event bus: the Admetos org an organization signed in
-- under, and an outbox of domain events written in the same transaction as the change.
ALTER TABLE "organization" ADD COLUMN "admetosIssuer" TEXT;
ALTER TABLE "organization" ADD COLUMN "admetosOrgId" TEXT;

CREATE TABLE "admetos_event_outbox" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "occurredAt" TIMESTAMPTZ NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_event_outbox_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admetos_event_outbox_nextAttemptAt_idx" ON "admetos_event_outbox"("nextAttemptAt");
