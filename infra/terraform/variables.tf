##############################################################################
# variables.tf — inputs for the InLine infrastructure
#
# Non-secret values go in environments/<env>.tfvars (committed).
# Secrets go in environments/<env>.secrets.tfvars (git-ignored).
##############################################################################

variable "environment" {
  description = "Environment name, used as a suffix on resource names and as a tag."
  type        = string
  validation {
    condition     = contains(["dev", "uat", "prod"], var.environment)
    error_message = "environment must be one of: dev, uat, prod."
  }
}

variable "subscription_id" {
  description = "Azure subscription that holds resource_group_name (not a secret)."
  type        = string
  validation {
    condition     = can(regex("^[0-9a-fA-F-]{36}$", var.subscription_id))
    error_message = "subscription_id must be a subscription GUID."
  }
}

variable "project" {
  description = "Short project name used in resource names."
  type        = string
  default     = "inline"
}

variable "unique_suffix" {
  description = "Short string that makes globally-unique names unique (web app hostnames)."
  type        = string
}

# ── Existing resources (looked up, never created or modified) ────────────────

variable "resource_group_name" {
  description = "Existing resource group to deploy into."
  type        = string
}

variable "app_service_plan_name" {
  description = "Existing Linux App Service plan (in resource_group_name) that will host the API."
  type        = string
}

variable "static_web_app_location" {
  description = "Region for the Static Web App (limited set: eastasia, eastus2, westus2, centralus, westeurope)."
  type        = string
  default     = "eastasia"
}

# ── Public URLs ──────────────────────────────────────────────────────────────
# InLine keeps the login session in an httpOnly cookie with SameSite=Strict.
# Browsers only send it when the web app and the API share a registrable domain
# (e.g. inline-dev.example.in and api-inline-dev.example.in). With the default
# *.azurestaticapps.net + *.azurewebsites.net hostnames, sign-in will not stick.

variable "client_url" {
  description = "Public web URL, e.g. https://inline-dev.cash-flow.in. Empty = Static Web App default hostname."
  type        = string
  default     = ""
}

variable "api_base_url" {
  description = "Public API URL, e.g. https://api-inline-dev.cash-flow.in. Empty = App Service default hostname."
  type        = string
  default     = ""
}

# ── API runtime settings (non-secret) ────────────────────────────────────────

variable "mongodb_db_name" {
  description = "Database name inside the Atlas cluster."
  type        = string
  default     = "inline"
}

variable "jwt_access_expiry" {
  type    = string
  default = "15m"
}

variable "jwt_refresh_expiry" {
  type    = string
  default = "7d"
}

variable "default_phone_country_code" {
  type    = string
  default = "+91"
}

variable "vapid_subject" {
  description = "Contact for Web Push (mailto: or https: URL)."
  type        = string
  default     = "mailto:admin@example.com"
}

# ── Secrets (set in environments/<env>.secrets.tfvars) ───────────────────────

variable "mongodb_uri" {
  description = "MongoDB Atlas connection string (mongodb+srv://...). From Atlas: Connect > Drivers."
  type        = string
  sensitive   = true
}

variable "google_client_id" {
  description = "Google OAuth client ID. Empty disables Google sign-in."
  type        = string
  default     = ""
  sensitive   = true
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "vapid_public_key" {
  description = "Web Push public key (pnpm vapid:generate). Empty disables push."
  type        = string
  default     = ""
}

variable "vapid_private_key" {
  type      = string
  default   = ""
  sensitive = true
}
