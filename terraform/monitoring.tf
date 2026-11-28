# Cloud Monitoring notification channel and alert policies.
#
# Note: Intentionally omits an always-on public HTTP uptime check so Cloud Run
# (min_instance_count = 0) can scale to zero cleanly and paused staging environments
# do not generate false-positive uptime incidents.

resource "google_monitoring_notification_channel" "email" {
  count        = var.alert_notification_email != "" ? 1 : 0
  project      = var.project_id
  display_name = "${var.app_name} (${var.environment}) Alerts"
  type         = "email"

  labels = {
    email_address = var.alert_notification_email
  }

  depends_on = [google_project_service.apis]
}

locals {
  alert_notification_channels = var.alert_notification_email != "" ? [google_monitoring_notification_channel.email[0].name] : []
}

# Alert on Cloud Run 5xx HTTP responses
resource "google_monitoring_alert_policy" "cloud_run_5xx" {
  project      = var.project_id
  display_name = "${var.app_name} (${var.environment}) - Cloud Run 5xx Errors"
  combiner     = "OR"

  conditions {
    display_name = "Cloud Run 5xx response count > 0"

    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"${var.app_name}\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      trigger {
        count = 1
      }

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = ["resource.label.service_name"]
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  notification_channels = local.alert_notification_channels

  documentation {
    content   = "Cloud Run service `${var.app_name}` (${var.environment}) returned one or more 5xx responses. Inspect Cloud Logging (`severity>=ERROR`) and Cloud Trace Explorer for correlated traces."
    mime_type = "text/markdown"
  }

  depends_on = [google_project_service.apis]
}

# Alert on Cloud Scheduler job failures (iRacing sync, weekly notification, DB backups)
resource "google_monitoring_alert_policy" "scheduler_failures" {
  project      = var.project_id
  display_name = "${var.app_name} (${var.environment}) - Cloud Scheduler Failures"
  combiner     = "OR"

  conditions {
    display_name = "Cloud Scheduler failed attempt count > 0"

    condition_threshold {
      filter          = "resource.type = \"cloud_scheduler_job\" AND metric.type = \"cloudscheduler.googleapis.com/job/attempt_count\" AND metric.labels.status != \"OK\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      trigger {
        count = 1
      }

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = ["resource.label.job_id"]
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  notification_channels = local.alert_notification_channels

  documentation {
    content   = "A Cloud Scheduler job in `${var.project_id}` (${var.environment}) failed. Check Cloud Scheduler execution logs and Cloud Run traces."
    mime_type = "text/markdown"
  }

  depends_on = [google_project_service.apis]
}

# Alert on failed Cloud Run Job executions (DB backups, restore tests, migrations)
resource "google_monitoring_alert_policy" "cloud_run_job_failures" {
  project      = var.project_id
  display_name = "${var.app_name} (${var.environment}) - Cloud Run Job Failures"
  combiner     = "OR"

  conditions {
    display_name = "Cloud Run Job failed execution count > 0"

    condition_threshold {
      filter          = "resource.type = \"cloud_run_job\" AND metric.type = \"run.googleapis.com/job/completed_execution_count\" AND metric.labels.result = \"failed\""
      duration        = "0s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0

      trigger {
        count = 1
      }

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = ["resource.label.job_name"]
      }
    }
  }

  alert_strategy {
    auto_close = "1800s"
  }

  notification_channels = local.alert_notification_channels

  documentation {
    content   = "A Cloud Run Job in `${var.project_id}` (${var.environment}) failed (e.g., DB backup, restore test, or migration). Inspect Cloud Run Jobs logs."
    mime_type = "text/markdown"
  }

  depends_on = [google_project_service.apis]
}
