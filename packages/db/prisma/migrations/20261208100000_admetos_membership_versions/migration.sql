-- The newest membership version admitted per (issuer, org, account), so
-- membership changes apply newest first. No foreign key: the mark outlives
-- the membership and the account.
CREATE TABLE "admetos_membership_marks" (
    "issuer" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "version" BIGINT NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admetos_membership_marks_pkey" PRIMARY KEY ("issuer","orgId","accountId")
);
