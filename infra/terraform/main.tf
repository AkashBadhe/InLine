##############################################################################
# main.tf — InLine on Azure (minimal)
#
# Uses (read-only lookups, never modified):
#   - existing resource group      var.resource_group_name
#   - existing App Service plan    var.app_service_plan_name
#
# Creates:
#   1. API Web App (NestJS, Node 20, WebSockets on) on the existing plan
#   2. Static Web App (Angular), Free tier
#   3. Optional custom domains for both
#   4. Generated app secrets (JWT secrets, entry-token key)
#
# The database is MongoDB Atlas (outside Azure); its connection string is passed in.
##############################################################################

locals {
  name_prefix = "${var.project}-${var.environment}"
  tags = {
    project     = var.project
    environment = var.environment
    managed_by  = "terraform"
  }

  api_app_name = "${var.project}api-${var.unique_suffix}-${var.environment}"
  web_app_name = "${var.project}web-${var.unique_suffix}-${var.environment}"

  api_host_custom = var.api_base_url != "" ? trimsuffix(trimprefix(trimprefix(var.api_base_url, "https://"), "http://"), "/") : ""
  web_host_custom = var.client_url != "" ? trimsuffix(trimprefix(trimprefix(var.client_url, "https://"), "http://"), "/") : ""

  api_url = var.api_base_url != "" ? trimsuffix(var.api_base_url, "/") : "https://${local.api_app_name}.azurewebsites.net"
  web_url = var.client_url != "" ? trimsuffix(var.client_url, "/") : "https://${azurerm_static_web_app.web.default_host_name}"

  # Free/Shared plans cannot keep the app always on. The API runs background jobs
  # (no-show timers, notifications) and holds WebSockets, so it must stay up.
  plan_supports_always_on = !contains(["F1", "D1", "FREE", "SHARED"], upper(data.azurerm_service_plan.existing.sku_name))
}

##############################################################################
# Existing resources (data sources = read-only)
##############################################################################

data "azurerm_resource_group" "existing" {
  name = var.resource_group_name
}

data "azurerm_service_plan" "existing" {
  name                = var.app_service_plan_name
  resource_group_name = data.azurerm_resource_group.existing.name
}

##############################################################################
# Generated secrets (stored only in local Terraform state, which is git-ignored)
##############################################################################

resource "random_password" "jwt_secret" {
  length  = 64
  special = false
}

resource "random_password" "jwt_refresh_secret" {
  length  = 64
  special = false
}

# Encrypts customer status-link tokens kept for Web Push. Must be exactly 32 bytes.
resource "random_bytes" "entry_token_key" {
  length = 32
}

##############################################################################
# 1. API Web App on the existing plan
##############################################################################

resource "azurerm_linux_web_app" "api" {
  name                = local.api_app_name
  resource_group_name = data.azurerm_resource_group.existing.name
  location            = data.azurerm_service_plan.existing.location # must match the plan
  service_plan_id     = data.azurerm_service_plan.existing.id
  https_only          = true
  tags                = local.tags

  site_config {
    always_on                         = local.plan_supports_always_on
    websockets_enabled                = true # live queue updates (Socket.IO)
    ftps_state                        = "Disabled"
    minimum_tls_version               = "1.2"
    health_check_path                 = "/api/health"
    health_check_eviction_time_in_min = 10
    app_command_line                  = "node dist/main.js"

    application_stack {
      node_version = "20-lts"
    }
  }

  app_settings = {
    NODE_ENV                       = "production"
    WEBSITE_RUN_FROM_PACKAGE       = "1"
    SCM_DO_BUILD_DURING_DEPLOYMENT = "false" # the GitHub Action ships a built package

    # Database (MongoDB Atlas)
    MONGODB_URI     = var.mongodb_uri
    MONGODB_DB_NAME = var.mongodb_db_name

    # Auth
    JWT_SECRET          = random_password.jwt_secret.result
    JWT_REFRESH_SECRET  = random_password.jwt_refresh_secret.result
    JWT_ACCESS_EXPIRY   = var.jwt_access_expiry
    JWT_REFRESH_EXPIRY  = var.jwt_refresh_expiry
    ENTRY_TOKEN_ENC_KEY = random_bytes.entry_token_key.base64

    # URLs
    PUBLIC_WEB_URL = local.web_url
    CLIENT_URL     = local.web_url
    CORS_ORIGIN    = local.web_url

    # Google sign-in (disabled when the client id is empty)
    GOOGLE_CLIENT_ID     = var.google_client_id
    GOOGLE_CLIENT_SECRET = var.google_client_secret
    GOOGLE_CALLBACK_URL  = var.google_client_id != "" ? "${local.api_url}/api/auth/google/callback" : ""

    # Web Push (disabled when keys are empty)
    VAPID_PUBLIC_KEY  = var.vapid_public_key
    VAPID_PRIVATE_KEY = var.vapid_private_key
    VAPID_SUBJECT     = var.vapid_subject

    NOTIFICATION_CONSOLE       = "false"
    DEFAULT_PHONE_COUNTRY_CODE = var.default_phone_country_code
    LOG_LEVEL                  = "info"
  }

  logs {
    http_logs {
      file_system {
        retention_in_days = 3
        retention_in_mb   = 35
      }
    }
    application_logs {
      file_system_level = "Information"
    }
  }

  lifecycle {
    # The GitHub Action deploys code; do not let Terraform fight over these.
    ignore_changes = [app_settings["WEBSITE_RUN_FROM_PACKAGE"]]

    # Fail at plan time, before anything is created, if the shared plan cannot host the API.
    precondition {
      condition     = local.plan_supports_always_on
      error_message = "App Service plan '${var.app_service_plan_name}' is on the ${data.azurerm_service_plan.existing.sku_name} tier. InLine needs B1 or higher (always on for background jobs, custom domain for sign-in). Upgrade it once with: az appservice plan update -g ${var.resource_group_name} -n ${var.app_service_plan_name} --sku B1"
    }
    precondition {
      condition     = lower(data.azurerm_service_plan.existing.os_type) == "linux"
      error_message = "App Service plan '${var.app_service_plan_name}' is ${data.azurerm_service_plan.existing.os_type}; the InLine API needs a Linux plan."
    }
  }
}

# Optional custom domain + free managed certificate for the API.
# DNS first: CNAME <api host> -> <api app>.azurewebsites.net and
#            TXT asuid.<api host> -> custom_domain_verification_id (see outputs).
resource "azurerm_app_service_custom_hostname_binding" "api" {
  count               = local.api_host_custom != "" ? 1 : 0
  hostname            = local.api_host_custom
  app_service_name    = azurerm_linux_web_app.api.name
  resource_group_name = data.azurerm_resource_group.existing.name
}

resource "azurerm_app_service_managed_certificate" "api" {
  count                      = local.api_host_custom != "" ? 1 : 0
  custom_hostname_binding_id = azurerm_app_service_custom_hostname_binding.api[0].id
  lifecycle {
    ignore_changes = [custom_hostname_binding_id]
  }
}

resource "azurerm_app_service_certificate_binding" "api" {
  count               = local.api_host_custom != "" ? 1 : 0
  hostname_binding_id = azurerm_app_service_custom_hostname_binding.api[0].id
  certificate_id      = azurerm_app_service_managed_certificate.api[0].id
  ssl_state           = "SniEnabled"
}

##############################################################################
# 2. Static Web App (Angular) — Free tier
##############################################################################

resource "azurerm_static_web_app" "web" {
  name                = local.web_app_name
  resource_group_name = data.azurerm_resource_group.existing.name
  location            = var.static_web_app_location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = local.tags
}

# Optional custom domain. DNS first: CNAME <web host> -> <swa default hostname>.
resource "azurerm_static_web_app_custom_domain" "web" {
  count             = local.web_host_custom != "" ? 1 : 0
  static_web_app_id = azurerm_static_web_app.web.id
  domain_name       = local.web_host_custom
  validation_type   = "cname-delegation"
}
