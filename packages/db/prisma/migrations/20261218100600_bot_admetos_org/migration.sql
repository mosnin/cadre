-- The Admetos org an outside agent's bot was provisioned for, so the agent's events reach it
-- after its organization links to another workspace or none.
ALTER TABLE "bots" ADD COLUMN "admetosOrgId" TEXT;

-- Bots provisioned before this column take their organization's current link.
UPDATE "bots" AS b
SET "admetosOrgId" = o."admetosOrgId"
FROM "spaces" AS s
JOIN "organization" AS o ON o."id" = s."organizationId"
WHERE b."spaceId" = s."id"
  AND b."admetosAgentId" IS NOT NULL
  AND b."admetosOrgId" IS NULL
  AND o."admetosIssuer" = b."admetosIssuer"
  AND o."admetosOrgId" IS NOT NULL;
