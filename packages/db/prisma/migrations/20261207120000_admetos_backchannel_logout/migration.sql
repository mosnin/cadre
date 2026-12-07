-- Sign in with Admetos: which Admetos session opened each Cadre session, and the
-- logout tokens already applied, so back-channel logout ends the right sessions once.
ALTER TABLE "session" ADD COLUMN "admetosSid" TEXT;
CREATE INDEX "session_admetosSid_idx" ON "session"("admetosSid");

CREATE TABLE "admetos_logout_tokens" (
    "jti" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admetos_logout_tokens_pkey" PRIMARY KEY ("jti")
);

CREATE INDEX "admetos_logout_tokens_expiresAt_idx" ON "admetos_logout_tokens"("expiresAt");
