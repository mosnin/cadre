-- An environment or snapshot outlives its agent until the reaper releases it at the provider.
ALTER TABLE "sandbox_environments" ALTER COLUMN "botId" DROP NOT NULL;

ALTER TABLE "sandbox_environments" DROP CONSTRAINT "sandbox_environments_botId_fkey";

ALTER TABLE "sandbox_environments" ADD CONSTRAINT "sandbox_environments_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Whose claim an operation is: a late finish of a claim that was taken over changes nothing.
ALTER TABLE "sandbox_environment_operations" ADD COLUMN "token" TEXT;
