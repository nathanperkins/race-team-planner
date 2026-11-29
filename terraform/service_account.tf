# Web application Cloud Run service account (no GCS backup access, no job invoker, no direct DB URL or backup key)
resource "google_service_account" "cloud_run_sa" {
  account_id   = "${var.app_name}-runner"
  display_name = "Cloud Run Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}

# Allow the Cloud Run SA to write traces via the legacy Cloud Trace API (kept for safe rollout/rollback until #249 is verified in staging & prod)
resource "google_project_iam_member" "cloud_run_sa_trace_agent" {
  project = var.project_id
  role    = "roles/cloudtrace.agent"
  member  = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

# Allow the Cloud Run SA to write traces via the native GCP Telemetry OTLP endpoint (telemetry.googleapis.com)
resource "google_project_iam_member" "cloud_run_sa_telemetry_traces_writer" {
  project = var.project_id
  role    = "roles/telemetry.tracesWriter"
  member  = "serviceAccount:${google_service_account.cloud_run_sa.email}"
}

# Dedicated service accounts for database jobs and Cloud Scheduler (account_id <= 30 chars)
resource "google_service_account" "db_migrate_sa" {
  account_id   = "${var.app_name}-migrate"
  display_name = "DB Migration Job Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}

resource "google_service_account" "db_backup_sa" {
  account_id   = "${var.app_name}-backup"
  display_name = "DB Backup Job Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}

resource "google_service_account" "db_restore_test_sa" {
  account_id   = "${var.app_name}-restest"
  display_name = "DB Restore Test Job Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}

resource "google_service_account" "db_admin_sa" {
  account_id   = "${var.app_name}-dbadmin"
  display_name = "Manual DB Restore/Wipe Job Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}

resource "google_service_account" "scheduler_sa" {
  account_id   = "${var.app_name}-sched"
  display_name = "Cloud Scheduler Job Invoker Service Account for ${var.app_name}"

  depends_on = [google_project_service.apis]
}
