# Safe key input. The value is typed into a masked prompt, never shown, never
# echoed, never written to PowerShell history, and never placed in this repo.
#
#   .\scripts\save-key.ps1 -Role owner
#   .\scripts\save-key.ps1 -Role agent
#   .\scripts\save-key.ps1 -Role shop
#
# It writes the key to C:\Users\User\coin-keys\<role>.json, locks that file to
# your Windows account only, and puts the FILE PATH (never the value) in .env.
#
# Paste either form at the prompt:
#   - the whole wallet export, the JSON holding "signKey" and "verifyKey"
#   - or just the 64-character hex signKey on its own

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('owner', 'agent', 'shop', 'renewer', 'recorder')]
    [string]$Role,

    [string]$KeyDir = 'C:\Users\User\coin-keys',

    [string]$Address
)

$ErrorActionPreference = 'Stop'

function Write-Step { param([string]$Text) Write-Host "`n== $Text" -ForegroundColor Cyan }
function Write-Good { param([string]$Text) Write-Host "   $Text" -ForegroundColor Green }
function Write-Warn { param([string]$Text) Write-Host "   $Text" -ForegroundColor Yellow }

$envVars = @{
    owner    = @{ Account = 'COIN_OWNER_ACCOUNT';           KeyFile = 'COIN_OWNER_KEY_FILE' }
    agent    = @{ Account = 'COIN_AGENT_ACCOUNT';           KeyFile = 'COIN_AGENT_KEY_FILE' }
    shop     = @{ Account = 'WINE_SHOP_ACCOUNT';            KeyFile = 'WINE_SHOP_KEY_FILE' }
    renewer  = @{ Account = 'COIN_RENEWER_ACCOUNT';         KeyFile = 'COIN_RENEWER_KEY_FILE' }
    recorder = @{ Account = 'COIN_SPEND_RECORDER_ACCOUNT';  KeyFile = 'COIN_SPEND_RECORDER_KEY_FILE' }
}
$names = $envVars[$Role]

$repoRoot = Split-Path -Parent $PSScriptRoot

# --- the key folder must be outside the repo --------------------------------

$resolvedKeyDir = [System.IO.Path]::GetFullPath($KeyDir)
$resolvedRepo   = [System.IO.Path]::GetFullPath($repoRoot)
if ($resolvedKeyDir.StartsWith($resolvedRepo, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to write a key inside the repository: $resolvedKeyDir is under $resolvedRepo. Pass -KeyDir somewhere else."
}

if (-not (Test-Path $resolvedKeyDir)) {
    New-Item -ItemType Directory -Path $resolvedKeyDir -Force | Out-Null
    Write-Good "Created $resolvedKeyDir"
}

$target = Join-Path $resolvedKeyDir "$Role.json"
if (Test-Path $target) {
    Write-Warn "$target already exists."
    $answer = Read-Host "   Overwrite it? (y/N)"
    if ($answer -ne 'y') { Write-Host "   Left alone. Nothing changed."; exit 0 }
}

# --- the masked prompt ------------------------------------------------------

Write-Step "Paste the $Role key"
Write-Host "   Nothing you type here is displayed, logged, or sent anywhere." -ForegroundColor DarkGray
Write-Host "   Accepts the whole wallet export JSON, or just the hex signKey." -ForegroundColor DarkGray
Write-Host ""

$secure = Read-Host "   $Role key" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $pasted = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

if ([string]::IsNullOrWhiteSpace($pasted)) { throw "Nothing was pasted. Run it again." }
$pasted = $pasted.Trim()

# --- work out what we were given, without ever printing it ------------------

$signKey = $null
$verifyKey = $null
$addressFromKey = $null

if ($pasted.StartsWith('{')) {
    try { $parsed = $pasted | ConvertFrom-Json } catch { throw "That looked like JSON but did not parse. Check you copied the whole file." }

    # The wallet export nests these differently across versions. Try the shapes.
    $candidates = @(
        $parsed,
        $parsed.value,
        $parsed.accountKeys,
        $parsed.value.accountKeys.keys.'0'.keys.'0',
        $parsed.accountKeys.keys.'0'.keys.'0'
    )
    foreach ($c in $candidates) {
        if ($null -ne $c -and $null -ne $c.signKey) { $signKey = $c.signKey; $verifyKey = $c.verifyKey; break }
    }
    foreach ($a in @($parsed.address, $parsed.value.address, $parsed.accountAddress)) {
        if (-not [string]::IsNullOrWhiteSpace($a)) { $addressFromKey = $a; break }
    }
    if (-not $signKey) { throw "Could not find a signKey in that JSON. Paste just the 64-character hex signKey instead." }
}
elseif ($pasted -match '^[0-9a-fA-F]{64}$') {
    $signKey = $pasted.ToLower()
}
else {
    throw "Not recognised. Expected either the wallet export JSON, or a 64-character hex signKey. Got $($pasted.Length) characters."
}

if ($signKey -notmatch '^[0-9a-fA-F]{64}$') {
    throw "The signKey is not 64 hex characters. Nothing was written."
}

if (-not $Address) { $Address = $addressFromKey }
if (-not $Address) {
    Write-Host ""
    $Address = (Read-Host "   $Role account address (public, safe to see)").Trim()
}
if ($Address -notmatch '^[1-9A-HJ-NP-Za-km-z]{48,60}$') {
    throw "That does not look like a Concordium account address. Nothing was written."
}

# --- write it, locked down --------------------------------------------------

$record = [ordered]@{
    role      = $Role
    address   = $Address
    network   = 'testnet'
    signKey   = $signKey
    verifyKey = $verifyKey
    savedAt   = (Get-Date).ToUniversalTime().ToString('o')
}
$json = $record | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($target, $json, (New-Object System.Text.UTF8Encoding $false))

# Only this Windows account may read it.
$acl = Get-Acl $target
$acl.SetAccessRuleProtection($true, $false)
$acl.Access | ForEach-Object { $acl.RemoveAccessRule($_) | Out-Null }
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'Allow')
$acl.AddAccessRule($rule)
Set-Acl -Path $target -AclObject $acl

Write-Step "Saved"
Write-Good "$target"
Write-Good "readable only by $me"
Write-Good "key length verified, value never displayed"

# --- .env gets the path, never the value ------------------------------------

$envPath = Join-Path $repoRoot '.env'
if (-not (Test-Path $envPath)) {
    Copy-Item (Join-Path $repoRoot '.env.example') $envPath
    Write-Good "Created .env from .env.example"
}

$lines = [System.IO.File]::ReadAllLines($envPath)
function Set-EnvLine {
    param([string[]]$Lines, [string]$Key, [string]$Value)
    $found = $false
    $out = foreach ($line in $Lines) {
        if ($line -match "^\s*$([regex]::Escape($Key))\s*=") { $found = $true; "$Key=$Value" } else { $line }
    }
    if (-not $found) { $out = @($out) + @("$Key=$Value") }
    return @($out)
}
$lines = Set-EnvLine -Lines $lines -Key $names.Account -Value $Address
$lines = Set-EnvLine -Lines $lines -Key $names.KeyFile -Value $target
[System.IO.File]::WriteAllLines($envPath, $lines, (New-Object System.Text.UTF8Encoding $false))

Write-Good "$($names.Account) and $($names.KeyFile) written to .env"

# --- make sure we did not just arm a leak -----------------------------------

Write-Step "Leak check"
Push-Location $repoRoot
try {
    $ignored = git check-ignore .env 2>$null
    if ($ignored) { Write-Good ".env is gitignored" } else { Write-Warn ".env is NOT gitignored. Stop and fix .gitignore before committing." }

    $tracked = git ls-files --error-unmatch .env 2>$null
    if ($tracked) { Write-Warn ".env is TRACKED by git. Run: git rm --cached .env" } else { Write-Good ".env is not tracked" }

    $leaked = git grep -I -l $signKey -- . 2>$null
    if ($leaked) { Write-Warn "That key appears in tracked files: $leaked" } else { Write-Good "key value appears in no tracked file" }
} finally { Pop-Location }

Write-Host ""
Write-Host "Done. Paste me nothing. Just say '$Role saved'." -ForegroundColor Cyan
