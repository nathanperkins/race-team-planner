-- Drop unused Discord OAuth token columns from Account after #237 stopped
-- persisting them and cleared existing encrypted values (#217).
ALTER TABLE "Account"
DROP COLUMN IF EXISTS "access_token",
DROP COLUMN IF EXISTS "refresh_token",
DROP COLUMN IF EXISTS "id_token";
