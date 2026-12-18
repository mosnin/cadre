-- Signing keys the issuer retired at once: anything they signed is refused from now on.
CREATE TABLE "admetos_retired_signing_keys" (
    "issuer" TEXT NOT NULL,
    "kid" TEXT NOT NULL,
    "retiredAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_retired_signing_keys_pkey" PRIMARY KEY ("issuer","kid")
);
