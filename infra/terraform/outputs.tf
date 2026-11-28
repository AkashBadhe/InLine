##############################################################################
# outputs.tf
##############################################################################

output "api_app_name" {
  description = "API Web App name (GitHub secret AZURE_API_APP_NAME_<ENV>)."
  value       = azurerm_linux_web_app.api.name
}

output "api_url" {
  description = "Public API base URL (GitHub secret AZURE_API_BASE_URL_<ENV>)."
  value       = local.api_url
}

output "api_default_hostname" {
  value = azurerm_linux_web_app.api.default_hostname
}

output "api_outbound_ips" {
  description = "Add these to the MongoDB Atlas IP Access List (Atlas > Network Access)."
  value       = azurerm_linux_web_app.api.possible_outbound_ip_address_list
}

output "api_custom_domain_verification_id" {
  description = "TXT record value for asuid.<api host> when using a custom API domain."
  value       = azurerm_linux_web_app.api.custom_domain_verification_id
  sensitive   = true
}

output "web_url" {
  value = local.web_url
}

output "web_default_hostname" {
  description = "CNAME target for the custom web domain."
  value       = azurerm_static_web_app.web.default_host_name
}

output "static_web_app_api_key" {
  description = "Deployment token (GitHub secret AZURE_STATIC_WEB_APPS_API_TOKEN_<ENV>). Run: terraform output -raw static_web_app_api_key"
  value       = azurerm_static_web_app.web.api_key
  sensitive   = true
}

output "next_steps" {
  value = <<-EOT
    InLine infrastructure ready for: ${var.environment}

    1. MongoDB Atlas > Network Access: allow the IPs in `terraform output api_outbound_ips`.
    2. GitHub repository secrets:
         AZURE_API_APP_NAME_${upper(var.environment)}            = ${azurerm_linux_web_app.api.name}
         AZURE_API_BASE_URL_${upper(var.environment)}            = ${local.api_url}
         AZURE_API_PUBLISH_PROFILE_${upper(var.environment)}     = Portal > ${azurerm_linux_web_app.api.name} > Download publish profile
         AZURE_STATIC_WEB_APPS_API_TOKEN_${upper(var.environment)} = terraform output -raw static_web_app_api_key
    3. Google sign-in: add authorized redirect URI ${local.api_url}/api/auth/google/callback
    4. Push to the branch to deploy (see .github/workflows).
  EOT
}
