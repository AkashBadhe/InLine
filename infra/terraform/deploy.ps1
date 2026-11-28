##############################################################################
# deploy.ps1 — Terraform plan/apply for one InLine environment
#
# Usage (from infra/terraform):
#   .\deploy.ps1 -Env dev           # plan only (changes nothing)
#   .\deploy.ps1 -Env dev -Apply    # plan + apply
#
# Steps: check az login -> init -> select/create workspace -> plan -> apply.
# Each environment has its own workspace, so environments never share state.
##############################################################################

param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("dev", "uat", "prod")]
  [string]$Env,

  [switch]$Apply
)

$ErrorActionPreference = "Stop"
$ScriptDir = $PSScriptRoot

function Fail($msg) { Write-Host "ERROR: $msg" -ForegroundColor Red; exit 1 }

# 1. Azure login
Write-Host "`n[1/5] Checking Azure login..." -ForegroundColor Cyan
$sub = az account show --query "{name:name, id:id}" -o json 2>$null | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $sub) { Fail "Not logged in. Run: az login" }
Write-Host "      Logged in. Terraform targets the subscription_id set in environments\$Env.tfvars." -ForegroundColor Green

# 2. Var files
$envVarFile     = Join-Path $ScriptDir "environments\$Env.tfvars"
$secretsVarFile = Join-Path $ScriptDir "environments\$Env.secrets.tfvars"
if (-not (Test-Path $envVarFile)) { Fail "Missing $envVarFile" }
if (-not (Test-Path $secretsVarFile)) {
  Fail "Missing environments\$Env.secrets.tfvars. Copy environments\$Env.secrets.tfvars.example (or dev's) and fill it in."
}
$varArgs = @("-var-file=$envVarFile", "-var-file=$secretsVarFile")
Write-Host "`n[2/5] Using environments\$Env.tfvars + environments\$Env.secrets.tfvars" -ForegroundColor Cyan

# 3. Init
Write-Host "`n[3/5] terraform init..." -ForegroundColor Cyan
terraform -chdir="$ScriptDir" init -upgrade -input=false
if ($LASTEXITCODE -ne 0) { Fail "terraform init failed" }

# 4. Workspace
Write-Host "`n[4/5] Workspace: $Env" -ForegroundColor Cyan
$ErrorActionPreference = "Continue"
terraform -chdir="$ScriptDir" workspace select $Env 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) { terraform -chdir="$ScriptDir" workspace new $Env | Out-Null }
$ErrorActionPreference = "Stop"
$active = (terraform -chdir="$ScriptDir" workspace show).Trim()
if ($active -ne $Env) { Fail "Workspace mismatch: expected '$Env', got '$active'" }
Write-Host "      Active workspace: $active" -ForegroundColor Green

# 5. Plan
Write-Host "`n[5/5] terraform plan ($Env)..." -ForegroundColor Cyan
$planFile = Join-Path $ScriptDir "$Env.tfplan"
terraform -chdir="$ScriptDir" plan -input=false -out="$planFile" @varArgs
if ($LASTEXITCODE -ne 0) { Fail "terraform plan failed" }

if (-not $Apply) {
  Remove-Item $planFile -ErrorAction SilentlyContinue
  Write-Host "`nDry run complete. Nothing was changed. Add -Apply to create/update resources." -ForegroundColor Yellow
  exit 0
}

# 6. Apply exactly the plan that was shown
Write-Host "`n[6/6] terraform apply ($Env)..." -ForegroundColor Cyan
terraform -chdir="$ScriptDir" apply -input=false "$planFile"
$code = $LASTEXITCODE
Remove-Item $planFile -ErrorAction SilentlyContinue  # plan files can contain secrets
if ($code -ne 0) { Fail "terraform apply failed" }

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host " DEPLOYED: $Env" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
terraform -chdir="$ScriptDir" output next_steps
