##############################################################################
# environments/dev.tfvars — non-secret values for DEV (committed)
# Secrets live in dev.secrets.tfvars (git-ignored); see dev.secrets.tfvars.example.
##############################################################################

environment   = "dev"
project       = "inline"
unique_suffix = "akash2026"

# Existing resources to reuse (Terraform only reads these)
resource_group_name   = "rg-fincalc-dev"
app_service_plan_name = "asp-fincalc-dev"

static_web_app_location = "eastasia"

# Custom domains on one parent domain keep the login cookie working.
# Leave empty for the first apply, add DNS records, then set and re-apply.
client_url   = ""
api_base_url = ""

mongodb_db_name            = "inline"
jwt_access_expiry          = "15m"
jwt_refresh_expiry         = "7d"
default_phone_country_code = "+91"
vapid_subject              = "mailto:admin@example.com"
