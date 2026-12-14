-- One-click Connect Claude: OAuth sign-in for the MCP server. Additive only.
ALTER TABLE "Connection" ADD COLUMN "clientId" TEXT;
ALTER TABLE "Connection" ADD COLUMN "expiresAt" TIMESTAMP(3);
ALTER TABLE "Connection" ADD COLUMN "refreshHash" TEXT;
ALTER TABLE "Connection" ADD COLUMN "refreshExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Connection_refreshHash_key" ON "Connection"("refreshHash");

CREATE TABLE "OAuthClient" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "redirectUris" TEXT[],
    "secretHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OAuthClient_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OAuthClient_clientId_key" ON "OAuthClient"("clientId");

CREATE TABLE "OAuthCode" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OAuthCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OAuthCode_codeHash_key" ON "OAuthCode"("codeHash");
CREATE INDEX "OAuthCode_personId_idx" ON "OAuthCode"("personId");
ALTER TABLE "OAuthCode" ADD CONSTRAINT "OAuthCode_personId_fkey" FOREIGN KEY ("personId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
