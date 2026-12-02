resource "google_cloud_run_v2_job" "migrate" {
  name                = "${var.app_name}-migrate"
  location            = var.region
  deletion_protection = contains(["prod", "production"], lower(var.environment))

  labels = {
    name = "${var.app_name}-migrate-job"
  }

  template {
    task_count = 1

    template {
      max_retries     = 0
      service_account = google_service_account.db_migrate_sa.email

      containers {
        image = "us-docker.pkg.dev/cloudrun/container/hello"

        # Inject only DIRECT_URL for Prisma migrations (no app/Discord/iRacing secrets)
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
    google_secret_manager_secret_iam_member.migrate_access_db_direct_url
  ]
}
