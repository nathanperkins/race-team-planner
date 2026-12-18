variable "project_id" {
  description = "The GCP project ID"
  type        = string
}

variable "supabase_organization_id" {
  description = "Supabase Organization ID"
  type        = string
}

variable "supabase_access_token" {
  description = "Supabase Personal Access Token"
  type        = string
  sensitive   = true
}

variable "supabase_db_password" {
  description = "Password for the Supabase Database"
  type        = string
  sensitive   = true
}

variable "nextauth_secret" {
  description = "NextAuth Secret"
  type        = string
  sensitive   = true
}

variable "discord_id" {
  description = "Discord Application ID"
  type        = string
  sensitive   = true
}

variable "discord_secret" {
  description = "Discord Application Secret"
  type        = string
  sensitive   = true
}

variable "discord_bot_token" {
  description = "Discord Bot Token for membership verification"
  type        = string
  sensitive   = true
}

variable "discord_guild_id" {
  description = "Discord Guild ID to check membership against"
  type        = string
  sensitive   = true
}

variable "discord_admin_role_ids" {
  description = "Comma-separated list of Discord Role IDs that have admin privileges"
  type        = string
  default     = ""
}

variable "discord_notifications_channel_id" {
  description = "The Discord Channel ID where notifications should be sent"
  type        = string
  default     = ""
}

variable "discord_events_forum_id" {
  description = "The Discord Forum ID where event threads should be created"
  type        = string
  default     = ""
}

variable "iracing_username" {
  description = "iRacing Username for API synchronization"
  type        = string
  sensitive   = true
}

variable "iracing_password" {
  description = "iRacing Password for API synchronization"
  type        = string
  sensitive   = true
}

variable "iracing_client_id" {
  description = "iRacing Client ID (for Data API)"
  type        = string
  sensitive   = true
}

variable "iracing_client_secret" {
  description = "iRacing Client Secret (for Data API)"
  type        = string
  sensitive   = true
}

variable "iraceplan_api_key" {
  description = "Optional iRacePlan Public API v1 Headquarter Bearer token required for strategy link auto-sync (not a Personal key)"
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = !can(regex("[\r\n]", var.iraceplan_api_key))
    error_message = "iraceplan_api_key must be a single line without newline characters."
  }
}

variable "cron_secret" {
  description = "Optional legacy secret token for cron API routes (Cloud Scheduler now authenticates via OIDC)"
  type        = string
  default     = ""
  sensitive   = true
}


##########
# Defaults

variable "region" {
  description = "The GCP region to deploy to"
  type        = string
}

variable "app_name" {
  description = "The name of the application"
  type        = string
  default     = "race-team-planner"
}

variable "environment" {
  description = "The environment name (e.g., staging, prod)"
  type        = string
}

variable "supabase_region" {
  description = "Supabase Region (e.g. us-west-2)"
  type        = string
}

variable "nextauth_url" {
  description = "NextAuth URL (optional, can be inferred from Cloud Run URL if configured dynamically, but explicit is better)"
  type        = string
  default     = ""
}

variable "backup_encryption_key" {
  description = "GPG passphrase for encrypting database backups"
  type        = string
  sensitive   = true
}

variable "domain_name" {
  description = "Custom domain name (e.g. planner.example.com)"
  type        = string
  default     = ""
}

variable "app_title" {
  description = "The title of the application shown in the UI"
  type        = string
  default     = "Race Team Planner"
}

variable "club_name" {
  description = "Optional short club/community name used in UI copy (leave empty for generic team copy)"
  type        = string
  default     = ""

  validation {
    condition     = !can(regex("[\r\n]", var.club_name))
    error_message = "club_name must be a single line without newline characters."
  }
}

variable "feedback_url" {
  description = "The URL for reporting feedback and bugs"
  type        = string
  default     = ""
}

variable "user_guide_url" {
  description = "The URL for the User Guide (e.g., a YouTube video)"
  type        = string
  default     = ""
}

variable "app_locale" {
  description = "The locale to use for server-side formatting"
  type        = string
  default     = ""
}

variable "app_timezone" {
  description = "The timezone to use for server-side formatting (e.g. UTC, America/New_York)"
  type        = string
  default     = ""
}

variable "log_level" {
  description = "The log level for application logging (debug, info, warn, error). The app defaults to info in production."
  type        = string
  default     = ""
}

variable "secrets_version" {
  description = "Monotonic positive integer version for write-only Secret Manager payloads; increment when rotating or updating secret values in tfvars."
  type        = number
  default     = 1

  validation {
    condition     = var.secrets_version >= 1 && floor(var.secrets_version) == var.secrets_version
    error_message = "secrets_version must be a positive integer (>= 1)."
  }
}
