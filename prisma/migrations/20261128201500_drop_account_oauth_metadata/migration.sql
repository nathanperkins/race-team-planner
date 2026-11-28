-- Drop remaining unused OAuth metadata columns from Account (#258).
-- lib/auth-adapter.ts and lib/auth.config.ts already strip these fields on login.
ALTER TABLE "Account"
DROP COLUMN IF EXISTS "expires_at",
DROP COLUMN IF EXISTS "token_type",
DROP COLUMN IF EXISTS "scope",
DROP COLUMN IF EXISTS "session_state";
