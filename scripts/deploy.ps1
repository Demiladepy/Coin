# Deploy the relationship contract to testnet and instantiate it.
#
#   .\scripts\deploy.ps1                 # testnet, sender from .env
#   .\scripts\deploy.ps1 -Sender treasury
#   .\scripts\deploy.ps1 -Network mainnet -Sender treasury
#   .\scripts\deploy.ps1 -WhatIf          # print the commands, run nothing
#
# Prerequisites
#   1. .\scripts\build-contract.ps1 has produced concordium-out\module.wasm.v1
#   2. concordium-client on PATH, with the sender account imported:
#        concordium-client config account import <ADDRESS>.export --name treasury
#
# There is also a no-CLI route, which is easier if you only have the browser
# wallet: https://sctools.mainnet.concordium.software/ deploys and initializes
# through the Concordium Wallet for Web, on testnet or mainnet. If you use it,
# skip this script and put the resulting "<index>,<subindex>" into .env as
# COIN_CONTRACT yourself.
#
# On success this script writes COIN_CONTRACT into .env for you, because a
# hand-copied contract address is exactly the kind of thing that goes wrong at
# midnight before a submission.

param(
    [ValidateSet('testnet', 'mainnet')]
    [string]$Network = 'testnet',
    [string]$Sender,
    [int]$Energy = 10000,
    [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$module   = Join-Path $repoRoot 'contracts\coin-relationships\concordium-out\module.wasm.v1'
$envFile  = Join-Path $repoRoot '.env'

$grpcHost = if ($Network -eq 'testnet') { 'grpc.testnet.concordium.com' } else { 'grpc.mainnet.concordium.software' }
$grpcPort = 20000
$explorer = "https://ccdexplorer.io/$Network"

function Write-Step { param([string]$Text) Write-Host "`n== $Text" -ForegroundColor Cyan }

# --- checks -----------------------------------------------------------------

if (-not (Test-Path $module)) {
    throw "No module at $module. Run .\scripts\build-contract.ps1 first."
}

if (-not (Get-Command concordium-client -ErrorAction SilentlyContinue)) {
    throw "concordium-client is not on PATH. Download it from https://docs.concordium.com/en/mainnet/downloads.html and add its folder to PATH, or use the browser route at https://sctools.mainnet.concordium.software/"
}

# Read .env without a dotenv dependency: this script runs before pnpm does.
$envValues = @{}
if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
        if ($line -match '^\s*#') { continue }
        if ($line -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)$') {
            $envValues[$Matches[1]] = $Matches[2].Trim()
        }
    }
}

if (-not $Sender) {
    $Sender = $envValues['COIN_DEPLOY_SENDER']
    if (-not $Sender) {
        throw "No sender. Pass -Sender <name> (the --name you gave 'concordium-client config account import'), or set COIN_DEPLOY_SENDER in .env."
    }
}

# `--secure` is required to talk TLS to Concordium's hosted nodes, but the flag
# has moved between client versions. Ask the binary in front of us rather than
# assuming, so a version bump surfaces here instead of halfway through a deploy.
$deployHelp = (& concordium-client module deploy --help 2>&1) -join "`n"
$common = @('--grpc-ip', $grpcHost, '--grpc-port', $grpcPort)
if ($deployHelp -match '--secure') {
    $common += '--secure'
} else {
    Write-Host "This concordium-client has no --secure flag; connecting without it." -ForegroundColor Yellow
}

Write-Host "Network   : $Network ($grpcHost`:$grpcPort)" -ForegroundColor Gray
Write-Host "Module    : $module" -ForegroundColor Gray
Write-Host "Sender    : $Sender" -ForegroundColor Gray

# --- deploy -----------------------------------------------------------------

Write-Step 'Deploying the module'
$deployArgs = @('module', 'deploy', $module, '--sender', $Sender, '--name', 'coin_relationships') + $common
Write-Host "concordium-client $($deployArgs -join ' ')" -ForegroundColor DarkGray

if ($WhatIf) {
    Write-Host '(-WhatIf: not run)' -ForegroundColor Yellow
} else {
    $deployOut = & concordium-client @deployArgs 2>&1 | Tee-Object -Variable _ | Out-String
    Write-Host $deployOut
    if ($LASTEXITCODE -ne 0) { throw "module deploy failed with exit code $LASTEXITCODE" }

    # "Module successfully deployed with reference: '<64 hex>'."
    # Already-deployed modules report the same reference, which is fine: the
    # module is content-addressed, so a repeat deploy is a no-op we can proceed
    # from rather than an error to stop on.
    if ($deployOut -match "([a-f0-9]{64})") {
        $moduleRef = $Matches[1]
        Write-Host "Module reference: $moduleRef" -ForegroundColor Green
    } else {
        throw "Could not find a module reference in the output above. Deploy may have succeeded; check $explorer and pass the reference to 'concordium-client contract init' by hand."
    }
}

# --- initialize -------------------------------------------------------------

Write-Step 'Initializing coin_relationships'
# `init` takes no parameter: the contract has no privileged account and no
# configuration. Authority lives in each relationship's own terms.
$initArgs = @('contract', 'init', 'coin_relationships', '--contract', 'coin_relationships',
              '--sender', $Sender, '--energy', $Energy, '--name', 'coin') + $common
Write-Host "concordium-client $($initArgs -join ' ')" -ForegroundColor DarkGray

if ($WhatIf) {
    Write-Host '(-WhatIf: not run)' -ForegroundColor Yellow
    return
}

$initOut = & concordium-client @initArgs 2>&1 | Out-String
Write-Host $initOut
if ($LASTEXITCODE -ne 0) { throw "contract init failed with exit code $LASTEXITCODE" }

# "Contract successfully initialized with address: {"index":1234,"subindex":0}"
if ($initOut -match '"index"\s*:\s*(\d+)\s*,\s*"subindex"\s*:\s*(\d+)') {
    $index = $Matches[1]; $subindex = $Matches[2]
} elseif ($initOut -match '<(\d+),\s*(\d+)>') {
    $index = $Matches[1]; $subindex = $Matches[2]
} else {
    throw "Initialized, but could not parse the contract address from the output above. Put it into .env as COIN_CONTRACT=<index>,<subindex> by hand."
}

$address = "$index,$subindex"
Write-Host "`nContract address: $address" -ForegroundColor Green
Write-Host "Instance: $explorer/instance/$index/$subindex" -ForegroundColor Green

# --- write it back ----------------------------------------------------------

if (Test-Path $envFile) {
    $content = Get-Content $envFile -Raw
    if ($content -match '(?m)^COIN_CONTRACT\s*=.*$') {
        $content = $content -replace '(?m)^COIN_CONTRACT\s*=.*$', "COIN_CONTRACT=$address"
    } else {
        $content = $content.TrimEnd() + "`nCOIN_CONTRACT=$address`n"
    }
    # utf8 without BOM: dotenv readers choke on a BOM in front of the first key.
    [System.IO.File]::WriteAllText($envFile, $content, (New-Object System.Text.UTF8Encoding $false))
    Write-Host "Wrote COIN_CONTRACT=$address to .env" -ForegroundColor Green
} else {
    Write-Host "No .env yet. Copy .env.example to .env and set COIN_CONTRACT=$address" -ForegroundColor Yellow
}

Write-Host "`nNext: pnpm --filter @coin/core-gate start -- --world live" -ForegroundColor Cyan
