# Build the relationship contract with an embedded schema, then run the
# integration tests against the real Wasm module.
#
#   .\scripts\build-contract.ps1
#   .\scripts\build-contract.ps1 -SkipTests
#
# Needs cargo-concordium 5 on PATH (see README for the Windows install note).

param(
    [switch]$SkipTests,
    [switch]$Verifiable
)

$ErrorActionPreference = 'Stop'

$repoRoot    = Split-Path -Parent $PSScriptRoot
$contractDir = Join-Path $repoRoot 'contracts\coin-relationships'
$outFile     = 'concordium-out\module.wasm.v1'

# Windows MAX_PATH is 260 characters. Rust build-artifact paths are long, and
# overrunning the limit surfaces as a misleading "could not execute process ...
# The system cannot find the file specified (os error 2)". Keep the target
# directory short whenever the repository sits deep in the filesystem.
$probe = Join-Path $contractDir 'target\release\build\some-crate-0123456789abcdef\build_script_build-0123456789abcdef.exe'
if ($probe.Length -ge 250) {
    $shortTarget = Join-Path $env:USERPROFILE 'ct'
    Write-Host "Repository path is deep ($($contractDir.Length) chars); using CARGO_TARGET_DIR=$shortTarget" -ForegroundColor Yellow
    $env:CARGO_TARGET_DIR = $shortTarget
}

if (-not (Get-Command cargo-concordium -ErrorAction SilentlyContinue)) {
    throw "cargo-concordium is not on PATH. See the README: 'cargo install' cannot work on a windows-gnu toolchain; use the prebuilt binary from https://github.com/Concordium/concordium-smart-contract-tools/releases"
}

Push-Location $contractDir
try {
    # Schema embedding is the default in cargo-concordium 5; --schema-embed is
    # accepted but warns that it is redundant.
    # --schema-out writes the schema as its own file. The TypeScript client
    # needs those bytes to serialize parameters and decode return values, and
    # extracting them from the module's custom section at runtime would be a
    # wasm parser nobody should have to maintain.
    $buildArgs = @('concordium', 'build', '--out', $outFile, '--schema-out', 'concordium-out\schema.bin')
    if ($Verifiable) {
        # Reproducible build. Credibility point for a mainnet deployment, but it
        # needs Docker and takes considerably longer.
        $buildArgs += '--verifiable'
        $buildArgs += 'docker.io/concordium/verifiable-sc:1.85.0'
    }

    Write-Host "cargo $($buildArgs -join ' ')" -ForegroundColor Cyan
    & cargo @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "contract build failed with exit code $LASTEXITCODE" }

    $module = Join-Path $contractDir $outFile
    $size = (Get-Item $module).Length
    Write-Host "Built $outFile ($size bytes)" -ForegroundColor Green

    if (-not $SkipTests) {
        Write-Host 'cargo test' -ForegroundColor Cyan
        & cargo test
        if ($LASTEXITCODE -ne 0) { throw "tests failed with exit code $LASTEXITCODE" }
        Write-Host 'All contract tests passed.' -ForegroundColor Green
    }
}
finally {
    Pop-Location
}
