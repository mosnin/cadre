-- Better Auth 1.7's organization plugin records when an invitation was sent
-- and checks for the column at startup.
ALTER TABLE "invitation" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
