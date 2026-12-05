resource "google_cloud_scheduler_job" "sync_job" {
  name             = "${var.app_name}-sync-job"
  description      = "Triggers iRacing synchronization every 4 hours"
  schedule         = "0 */4 * * *"
  time_zone        = "UTC"
  attempt_deadline = "320s"

  http_target {
    http_method = "GET"
    uri         = "${google_cloud_run_v2_service.default.uri}/api/cron/sync"

    headers = {
      "Content-Type" = "application/json"
    }

    oidc_token {
      service_account_email = google_service_account.scheduler_sa.email
      audience              = local.cron_oidc_audience
    }
  }

  depends_on = [
    google_project_service.apis,
    google_cloud_run_v2_service.default,
    google_service_account.scheduler_sa
  ]
}

resource "google_cloud_scheduler_job" "sync_results_job" {
  name             = "${var.app_name}-sync-results"
  description      = "Triggers automated iRacing race results sync every 30 minutes"
  schedule         = "*/30 * * * *"
  time_zone        = "UTC"
  attempt_deadline = "320s"

  http_target {
    http_method = "GET"
    uri         = "${google_cloud_run_v2_service.default.uri}/api/cron/sync-results"

    headers = {
      "Content-Type" = "application/json"
    }

    oidc_token {
      service_account_email = google_service_account.scheduler_sa.email
      audience              = local.cron_oidc_audience
    }
  }

  depends_on = [
    google_project_service.apis,
    google_cloud_run_v2_service.default,
    google_service_account.scheduler_sa
  ]
}

resource "google_cloud_scheduler_job" "weekly_notification_job" {
  name             = "${var.app_name}-weekly-notification"
  description      = "Sends weekly race schedule notification on Wednesday at 8PM PST"
  schedule         = "0 20 * * 3" # Wednesday at 8PM PST
  time_zone        = "America/Los_Angeles"
  attempt_deadline = "320s"

  http_target {
    http_method = "GET"
    uri         = "${google_cloud_run_v2_service.default.uri}/api/cron/weekly-notification"

    headers = {
      "Content-Type" = "application/json"
    }

    oidc_token {
      service_account_email = google_service_account.scheduler_sa.email
      audience              = local.cron_oidc_audience
    }
  }

  depends_on = [
    google_project_service.apis,
    google_cloud_run_v2_service.default,
    google_service_account.scheduler_sa
  ]
}
