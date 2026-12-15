# Scoped Secret Manager resources (3 secrets per environment = 6 active versions
# across staging + prod, staying within Secret Manager's 6 free active versions tier).
# All secret versions use write-only secret_data_wo so plaintext values are never
# persisted in Terraform state; bump var.secrets_version when rotating secrets.

# 1. Web application runtime environment (excludes DIRECT_URL and BACKUP_ENCRYPTION_KEY)
resource "google_secret_manager_secret" "app_env" {
  secret_id = "${var.app_name}-env"
  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "app_env" {
  secret                 = google_secret_manager_secret.app_env.id
  secret_data_wo_version = tostring(var.secrets_version)
  secret_data_wo         = <<EOT
DATABASE_URL="postgresql://postgres.${supabase_project.main.id}:${urlencode(var.supabase_db_password)}@aws-0-${var.supabase_region}.pooler.supabase.com:6543/postgres?pgbouncer=true"
AUTH_SECRET="${var.nextauth_secret}"
NEXTAUTH_SECRET="${var.nextauth_secret}"
AUTH_DISCORD_ID="${var.discord_id}"
AUTH_DISCORD_SECRET="${var.discord_secret}"
IRACING_USERNAME="${var.iracing_username}"
IRACING_PASSWORD="${var.iracing_password}"
IRACING_CLIENT_ID="${var.iracing_client_id}"
IRACING_CLIENT_SECRET="${var.iracing_client_secret}"
IRACEPLAN_API_KEY="${var.iraceplan_api_key}"
DISCORD_BOT_TOKEN="${var.discord_bot_token}"
DISCORD_GUILD_ID="${var.discord_guild_id}"
DISCORD_ADMIN_ROLE_IDS="${var.discord_admin_role_ids}"
DISCORD_NOTIFICATIONS_CHANNEL_ID="${var.discord_notifications_channel_id}"
DISCORD_EVENTS_FORUM_ID="${var.discord_events_forum_id}"
CRON_SECRET="${var.cron_secret}"
APP_TITLE="${var.app_title}"
CLUB_NAME="${var.club_name}"
APP_LOCALE="${var.app_locale}"
APP_TIMEZONE="${var.app_timezone}"
FEEDBACK_URL="${var.feedback_url}"
USER_GUIDE_URL="${var.user_guide_url}"
LOG_LEVEL="${var.log_level}"
EOT

  lifecycle {
    create_before_destroy = true
  }
}

resource "google_secret_manager_secret_iam_member" "runner_access_env" {
  secret_id = google_secret_manager_secret.app_env.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

# 2. Direct PostgreSQL connection string (migrations, backups, manual restore/wipe only)
resource "google_secret_manager_secret" "db_direct_url" {
  secret_id = "${var.app_name}-db-direct-url"
  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "db_direct_url" {
  secret                 = google_secret_manager_secret.db_direct_url.id
  secret_data_wo_version = tostring(var.secrets_version)
  secret_data_wo         = "postgresql://postgres:${urlencode(var.supabase_db_password)}@db.${supabase_project.main.id}.supabase.co:5432/postgres?sslmode=verify-full"

  lifecycle {
    create_before_destroy = true
  }
}

resource "google_secret_manager_secret_iam_member" "migrate_access_db_direct_url" {
  secret_id = google_secret_manager_secret.db_direct_url.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_migrate_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "backup_access_db_direct_url" {
  secret_id = google_secret_manager_secret.db_direct_url.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_backup_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "db_admin_access_db_direct_url" {
  secret_id = google_secret_manager_secret.db_direct_url.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_admin_sa.email}"
}

# 3. Backup GPG encryption passphrase (backup, restore, restore-test jobs only)
resource "google_secret_manager_secret" "backup_encryption_key" {
  secret_id = "${var.app_name}-backup-key"
  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "backup_encryption_key" {
  secret                 = google_secret_manager_secret.backup_encryption_key.id
  secret_data_wo_version = tostring(var.secrets_version)
  secret_data_wo         = var.backup_encryption_key

  lifecycle {
    create_before_destroy = true
  }
}

resource "google_secret_manager_secret_iam_member" "backup_access_encryption_key" {
  secret_id = google_secret_manager_secret.backup_encryption_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_backup_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "restore_test_access_encryption_key" {
  secret_id = google_secret_manager_secret.backup_encryption_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_restore_test_sa.email}"
}

resource "google_secret_manager_secret_iam_member" "db_admin_access_encryption_key" {
  secret_id = google_secret_manager_secret.backup_encryption_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.db_admin_sa.email}"
}
