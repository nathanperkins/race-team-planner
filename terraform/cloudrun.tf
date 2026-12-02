locals {
  cron_oidc_audience = "https://${var.app_name}-${data.google_project.project.number}.${var.region}.run.app"
}

# Cloud Run Service
resource "google_cloud_run_v2_service" "default" {
  name                = var.app_name
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = contains(["prod", "production"], lower(var.environment))

  labels = {
    name = "${var.app_name}-service"
  }

  scaling {
    min_instance_count = 0
    max_instance_count = 1
  }

  template {
    service_account = google_service_account.cloud_run_sa.email

    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = "us-docker.pkg.dev/cloudrun/container/hello" # Placeholder to bootstrap service. Real image updated by CI/CD.

      env {
        name  = "NEXTAUTH_URL"
        value = var.nextauth_url != "" ? var.nextauth_url : (var.domain_name != "" ? "https://${var.domain_name}" : "https://${var.app_name}-${data.google_project.project.number}.${var.region}.run.app")
      }
      env {
        name  = "AUTH_URL"
        value = var.nextauth_url != "" ? var.nextauth_url : (var.domain_name != "" ? "https://${var.domain_name}" : "https://${var.app_name}-${data.google_project.project.number}.${var.region}.run.app")
      }
      env {
        name  = "AUTH_TRUST_HOST"
        value = "true"
      }
      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }
      env {
        name  = "CRON_OIDC_SERVICE_ACCOUNT_EMAIL"
        value = google_service_account.scheduler_sa.email
      }
      env {
        name  = "CRON_OIDC_AUDIENCE"
        value = local.cron_oidc_audience
      }
      resources {
        limits = {
          cpu    = "1000m"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      volume_mounts {
        name       = "secrets"
        mount_path = "/secrets"
      }

      # Verify HTTP + DB readiness after instrumentation register() completes before
      # routing traffic. Deliberately omit a DB-dependent liveness_probe so transient
      # Supabase pooler hiccups do not crash-loop healthy containers.
      # Omit `port` inside http_get for hashicorp/google v8 compatibility.
      startup_probe {
        initial_delay_seconds = 5
        timeout_seconds       = 5
        period_seconds        = 10
        failure_threshold     = 6

        http_get {
          path = "/api/health"
        }
      }
    }

    volumes {
      name = "secrets"
      secret {
        secret = google_secret_manager_secret.app_env.secret_id
        items {
          version = "latest"
          path    = ".env"
        }
      }
    }
  }

  depends_on = [
    google_artifact_registry_repository.app_repo,
    google_secret_manager_secret_version.app_env,
    google_secret_manager_secret_iam_member.runner_access_env
  ]

  lifecycle {
    ignore_changes = [
      template[0].containers[0].image, # Ignore image changes as Cloud Build updates it
      client,
      client_version
    ]
  }
}

# Allow unauthenticated access
resource "google_cloud_run_service_iam_member" "public_access" {
  service  = google_cloud_run_v2_service.default.name
  location = google_cloud_run_v2_service.default.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# Custom Domain Mapping (Native)
resource "google_cloud_run_domain_mapping" "custom_domain" {
  count    = var.domain_name != "" ? 1 : 0
  location = var.region
  name     = var.domain_name

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.default.name
  }

  lifecycle {
    ignore_changes = [
      metadata,
    ]
  }
}
