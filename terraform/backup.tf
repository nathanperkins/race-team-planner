# GCS Bucket for database backups
resource "google_storage_bucket" "db_backups" {
  name                     = "${var.project_id}-db-backups"
  location                 = var.region
  force_destroy            = false
  public_access_prevention = "enforced"

  # Enable versioning for extra safety
  versioning {
    enabled = true
  }

  # Lifecycle rules for backup retention
  # Files are organized by prefix: hourly/, weekly/

  # Hourly backups: keep 7 days
  lifecycle_rule {
    condition {
      age            = 7
      matches_prefix = ["hourly/"]
      with_state     = "ANY"
    }
    action {
      type = "Delete"
    }
  }

  # Weekly backups: keep 16 weeks (112 days)
  lifecycle_rule {
    condition {
      age            = 112
      matches_prefix = ["weekly/"]
      with_state     = "ANY"
    }
    action {
      type = "Delete"
    }
  }

  # Retain noncurrent versions for 7 days for incident recovery
  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 7
      with_state                 = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  uniform_bucket_level_access = true

  depends_on = [google_project_service.apis]
}

# Least-privilege GCS IAM bindings:
# - db_backup_sa: objectCreator + objectViewer (gcloud storage cp checks destination
#   metadata via storage.objects.get before uploading, while omitting storage.objects.delete
#   still prevents deleting or overwriting existing backups)
# - db_restore_test_sa: read-only (objectViewer)
# - db_admin_sa: read-only (objectViewer for manual restores)
# - cloud_run_sa (public web app): NO access to backup bucket
resource "google_storage_bucket_iam_member" "backup_creator" {
  bucket = google_storage_bucket.db_backups.name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.db_backup_sa.email}"
}

resource "google_storage_bucket_iam_member" "backup_viewer" {
  bucket = google_storage_bucket.db_backups.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.db_backup_sa.email}"
}

resource "google_storage_bucket_iam_member" "restore_test_viewer" {
  bucket = google_storage_bucket.db_backups.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.db_restore_test_sa.email}"
}

resource "google_storage_bucket_iam_member" "db_admin_viewer" {
  bucket = google_storage_bucket.db_backups.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.db_admin_sa.email}"
}

# Cloud Run Job for database backup
resource "google_cloud_run_v2_job" "db_backup" {
  name                = "${var.app_name}-db-backup"
  location            = var.region
  deletion_protection = contains(["prod", "production"], lower(var.environment))

  labels = {
    name = "${var.app_name}-db-backup-job"
  }

  template {
    task_count = 1

    template {
      max_retries     = 1
      timeout         = "300s"
      service_account = google_service_account.db_backup_sa.email

      containers {
        image   = "us-docker.pkg.dev/cloudrun/container/hello"
        command = ["/scripts/backup-db.sh"]

        env {
          name  = "BACKUP_BUCKET"
          value = google_storage_bucket.db_backups.name
        }
        env {
          name = "DIRECT_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.db_direct_url.secret_id
              version = "latest"
            }
          }
        }
        env {
          name = "BACKUP_ENCRYPTION_KEY"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.backup_encryption_key.secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_storage_bucket.db_backups,
    google_secret_manager_secret_version.db_direct_url,
    google_secret_manager_secret_version.backup_encryption_key,
    google_secret_manager_secret_iam_member.backup_access_db_direct_url,
    google_secret_manager_secret_iam_member.backup_access_encryption_key
  ]
}

# Cloud Scheduler to trigger hourly backups
resource "google_cloud_scheduler_job" "db_backup_job" {
  name             = "${var.app_name}-db-backup-hourly"
  description      = "Triggers database backup every hour"
  schedule         = "0 * * * *"
  time_zone        = "UTC"
  attempt_deadline = "320s"

  http_target {
    http_method = "POST"
    uri         = "https://${var.region}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${var.project_id}/jobs/${google_cloud_run_v2_job.db_backup.name}:run"

    oauth_token {
      service_account_email = google_service_account.scheduler_sa.email
    }
  }

  depends_on = [
    google_project_service.apis,
    google_cloud_run_v2_job.db_backup,
    google_cloud_run_v2_job_iam_member.db_backup_invoker
  ]
}

# Allow only the dedicated scheduler service account to invoke the backup job
resource "google_cloud_run_v2_job_iam_member" "db_backup_invoker" {
  project  = google_cloud_run_v2_job.db_backup.project
  location = google_cloud_run_v2_job.db_backup.location
  name     = google_cloud_run_v2_job.db_backup.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.scheduler_sa.email}"
}

# Cloud Run Job for database restore (manual trigger only)
# Usage: gcloud run jobs execute ${var.app_name}-db-restore \
#          --update-env-vars BACKUP_PATH=gs://bucket/hourly/backup-xxx.sql.gz.gpg
resource "google_cloud_run_v2_job" "db_restore" {
  name                = "${var.app_name}-db-restore"
  location            = var.region
  deletion_protection = contains(["prod", "production"], lower(var.environment))

  labels = {
    name = "${var.app_name}-db-restore-job"
  }

  template {
    task_count = 1

    template {
      max_retries     = 0      # No retries for restore - must be intentional
      timeout         = "600s" # 10 minutes for large restores
      service_account = google_service_account.db_admin_sa.email

      containers {
        image   = "us-docker.pkg.dev/cloudrun/container/hello"
        command = ["/scripts/restore-db.sh"]

        # BACKUP_PATH must be overridden at execution time via --update-env-vars
        env {
          name  = "BACKUP_PATH"
          value = "OVERRIDE_ME"
        }
        env {
          name = "DIRECT_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.db_direct_url.secret_id
              version = "latest"
            }
          }
        }
        env {
          name = "BACKUP_ENCRYPTION_KEY"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.backup_encryption_key.secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_storage_bucket.db_backups,
    google_secret_manager_secret_version.db_direct_url,
    google_secret_manager_secret_version.backup_encryption_key,
    google_secret_manager_secret_iam_member.db_admin_access_db_direct_url,
    google_secret_manager_secret_iam_member.db_admin_access_encryption_key
  ]
}

# Cloud Run Job for weekly backup restore test (isolated: NO database credentials mounted)
resource "google_cloud_run_v2_job" "db_restore_test" {
  name                = "${var.app_name}-db-restore-test"
  location            = var.region
  deletion_protection = contains(["prod", "production"], lower(var.environment))

  labels = {
    name = "${var.app_name}-db-restore-test-job"
  }

  template {
    task_count = 1

    template {
      max_retries     = 0
      timeout         = "900s" # 15 minutes for full restore test
      service_account = google_service_account.db_restore_test_sa.email

      containers {
        image   = "us-docker.pkg.dev/cloudrun/container/hello"
        command = ["/scripts/test-restore.sh"]

        env {
          name  = "BACKUP_BUCKET"
          value = google_storage_bucket.db_backups.name
        }
        env {
          name = "BACKUP_ENCRYPTION_KEY"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.backup_encryption_key.secret_id
              version = "latest"
            }
          }
        }

        resources {
          limits = {
            cpu    = "2"
            memory = "2Gi"
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_storage_bucket.db_backups,
    google_secret_manager_secret_version.backup_encryption_key,
    google_secret_manager_secret_iam_member.restore_test_access_encryption_key
  ]
}

# Cloud Scheduler to trigger weekly restore test (Sundays at 3am UTC)
resource "google_cloud_scheduler_job" "db_restore_test_job" {
  name             = "${var.app_name}-db-restore-test-weekly"
  description      = "Triggers backup restore test every Sunday"
  schedule         = "0 3 * * 0" # 3am UTC on Sundays
  time_zone        = "UTC"
  attempt_deadline = "600s"

  http_target {
    http_method = "POST"
    uri         = "https://${var.region}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${var.project_id}/jobs/${google_cloud_run_v2_job.db_restore_test.name}:run"

    oauth_token {
      service_account_email = google_service_account.scheduler_sa.email
    }
  }

  depends_on = [
    google_project_service.apis,
    google_cloud_run_v2_job.db_restore_test,
    google_cloud_run_v2_job_iam_member.db_restore_test_invoker
  ]
}

# Allow only the dedicated scheduler service account to invoke the restore test job
resource "google_cloud_run_v2_job_iam_member" "db_restore_test_invoker" {
  project  = google_cloud_run_v2_job.db_restore_test.project
  location = google_cloud_run_v2_job.db_restore_test.location
  name     = google_cloud_run_v2_job.db_restore_test.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.scheduler_sa.email}"
}

# Cloud Run Job for database wipe (non-production environments only; manual trigger with explicit CONFIRM_WIPE_PROJECT)
# Usage: gcloud run jobs execute ${var.app_name}-db-wipe \
#          --update-env-vars CONFIRM_WIPE_PROJECT=${var.project_id}
resource "google_cloud_run_v2_job" "db_wipe" {
  count               = lower(var.environment) != "prod" && lower(var.environment) != "production" ? 1 : 0
  name                = "${var.app_name}-db-wipe"
  location            = var.region
  deletion_protection = false

  labels = {
    name = "${var.app_name}-db-wipe-job"
  }

  template {
    task_count = 1

    template {
      max_retries     = 0
      timeout         = "300s"
      service_account = google_service_account.db_admin_sa.email

      containers {
        image   = "us-docker.pkg.dev/cloudrun/container/hello"
        command = ["/scripts/wipe-db.sh"]

        env {
          name  = "ENVIRONMENT"
          value = var.environment
        }
        env {
          name  = "PROJECT_ID"
          value = var.project_id
        }
        env {
          name = "DIRECT_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.db_direct_url.secret_id
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_secret_manager_secret_version.db_direct_url,
    google_secret_manager_secret_iam_member.db_admin_access_db_direct_url
  ]
}
