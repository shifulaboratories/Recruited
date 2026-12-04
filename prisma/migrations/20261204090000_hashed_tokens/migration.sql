-- Store session and MCP connection tokens as SHA-256 hashes, as reset links
-- and invites already are. Hashed in place, so every signed-in browser and
-- every connected assistant keeps working: the app hashes what it's given and
-- looks that up.

ALTER TABLE "Session" RENAME COLUMN "token" TO "tokenHash";
UPDATE "Session" SET "tokenHash" = encode(sha256(convert_to("tokenHash", 'UTF8')), 'hex');

ALTER TABLE "Connection" RENAME COLUMN "token" TO "tokenHash";
ALTER INDEX "Connection_token_key" RENAME TO "Connection_tokenHash_key";
ALTER TABLE "Connection" ADD COLUMN "hint" TEXT NOT NULL DEFAULT '';
UPDATE "Connection" SET "hint" = right("tokenHash", 4), "tokenHash" = encode(sha256(convert_to("tokenHash", 'UTF8')), 'hex');
