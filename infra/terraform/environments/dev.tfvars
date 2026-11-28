##############################################################################
# environments/dev.tfvars — non-secret values for DEV (committed)
# Secrets live in dev.secrets.tfvars (git-ignored); see dev.secrets.tfvars.example.
##############################################################################

environment   = "dev"
project       = "inline"
unique_suffix = "akash2026"

# Subscription that holds rg-cashflow-tf-dev (both VS subscriptions share a display name)
subscription_id = "331cbf42-fc77-4a51-8f29-757276f71cb1"

# Existing resources to reuse (Terraform only reads these).
# The cashflow dev resource group and its B1 Linux plan (created by the cash-book-app Terraform).
resource_group_name   = "rg-cashflow-tf-dev"
app_service_plan_name = "asp-cashflow-tf-dev"

static_web_app_location = "eastasia"

# Custom domains on one parent domain (cash-flow.in) keep the login cookie working.
# Two-step setup (see README "Custom domains"):
#   1st apply: leave both empty, then add the DNS records printed by `terraform output`.
#   2nd apply: uncomment the two lines below and re-apply.
client_url   = ""
api_base_url = ""
# client_url   = "https://q.cash-flow.in"
# api_base_url = "https://api-q.cash-flow.in"

mongodb_db_name            = "inline"
jwt_access_expiry          = "15m"
jwt_refresh_expiry         = "7d"
default_phone_country_code = "+91"
vapid_subject              = "mailto:admin@example.com"
