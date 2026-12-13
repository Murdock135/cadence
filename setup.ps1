#Requires -Version 5.1
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

$Arch = $env:PROCESSOR_ARCHITECTURE
Write-Host "=== Cadence Transcription Studio Setup ===" -ForegroundColor Cyan

$HasNvidia = $false
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
    try {
        $GpuName = (nvidia-smi --query-gpu=name --format=csv,noheader | Select-Object -First 1).Trim()
        if ($GpuName) {
            $HasNvidia = $true
            Write-Host "Detected: Windows ($Arch) + NVIDIA GPU ($GpuName)"
            Write-Host "Engine:   faster-whisper (CTranslate2 CUDA)"
        }
    } catch {}
}
if (-not $HasNvidia) {
    Write-Host "Detected: Windows ($Arch)"
    Write-Host "Engine:   faster-whisper (CTranslate2 CPU)"
}

Write-Host ""

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Error "uv is required. Install it with: powershell -ExecutionPolicy ByPass -c `"irm https://astral.sh/uv/install.ps1 | iex`""
    exit 1
}

Write-Host "[1/2] Installing Python environment for Windows..."
uv sync --locked

$DistIndex = Join-Path $RootDir "web\dist\index.html"
if (-not (Test-Path $DistIndex)) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Error "Node.js / npm is required to build the frontend bundle."
        exit 1
    }
    Write-Host "[2/2] Building web frontend..."
    if (-not (Test-Path (Join-Path $RootDir "web\node_modules"))) {
        npm --prefix (Join-Path $RootDir "web") install
    }
    npm --prefix (Join-Path $RootDir "web") run build
} else {
    Write-Host "[2/2] Web frontend bundle already built (web\dist\)."
}

Write-Host ""
Write-Host "Setup complete! Start the studio with:" -ForegroundColor Green
Write-Host "  .\run.ps1"
