##############################################################################
# terraform.tf — provider versions for the InLine infrastructure
##############################################################################

terraform {
  required_version = ">= 1.7.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.72"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # State is local, one state per environment via workspaces:
  #   terraform.tfstate.d/<env>/terraform.tfstate
  # State files contain the generated secrets. They are git-ignored; never commit them.
}

provider "azurerm" {
  features {}
  # Pinned per environment (both Visual Studio subscriptions have the same display name).
  subscription_id = var.subscription_id
}
