-- Additive Troven team authentication tables. Existing instances/messages are untouched.
CREATE TABLE "TrovenBootstrap" ("id" VARCHAR(32) NOT NULL, CONSTRAINT "TrovenBootstrap_pkey" PRIMARY KEY ("id"));
CREATE TABLE "TrovenUser" (
  "id" VARCHAR(191) NOT NULL, "name" VARCHAR(100) NOT NULL, "email" VARCHAR(254) NOT NULL,
  "passwordHash" VARCHAR(512) NOT NULL, "role" VARCHAR(16) NOT NULL DEFAULT 'member',
  "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "TrovenUser_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TrovenUser_email_key" ON "TrovenUser"("email");
CREATE TABLE "TrovenSession" (
  "id" VARCHAR(64) NOT NULL, "userId" VARCHAR(191) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "credentialStamp" VARCHAR(64) NOT NULL,
  CONSTRAINT "TrovenSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TrovenSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "TrovenUser"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "TrovenSession_userId_idx" ON "TrovenSession"("userId");
CREATE INDEX "TrovenSession_expiresAt_idx" ON "TrovenSession"("expiresAt");
