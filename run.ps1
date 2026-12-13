#Requires -Version 5.1
param(
    [string]$HostAddr = $(if ($env:HOST) { $env:HOST } else { "127.0.0.1" }),
    [int]$Port = $(if ($env:PORT) { [int]$env:PORT } else { 8420 }),
    [string]$Model = $(if ($env:MODEL_ID) { $env:MODEL_ID } else { "" }),
    [switch]$Build,
    [switch]$NoOpen
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

if (-not (Test-Path (Join-Path $RootDir ".venv"))) {
    & (Join-Path $RootDir "setup.ps1")
}

$DistIndex = Join-Path $RootDir "web\dist\index.html"
if ($Build -or -not (Test-Path $DistIndex)) {
    Write-Host "Building frontend bundle..."
    if (-not (Test-Path (Join-Path $RootDir "web\node_modules"))) {
        npm --prefix (Join-Path $RootDir "web") install
    }
    npm --prefix (Join-Path $RootDir "web") run build
}

$ServerArgs = @("-m", "transcription_tool.server", "--host", $HostAddr, "--port", "$Port", "--reload")
if ($Model) {
    $ServerArgs += @("--model", $Model)
}
if (-not $NoOpen) {
    $ServerArgs += "--open"
}

if (Get-Command uv -ErrorAction SilentlyContinue) {
    & uv run --locked python @ServerArgs
} else {
    $VenvPython = Join-Path $RootDir ".venv\Scripts\python.exe"
    if (Test-Path $VenvPython) {
        & $VenvPython @ServerArgs
    } else {
        Write-Error "Neither 'uv' nor '.venv\Scripts\python.exe' was found. Run .\setup.ps1 first."
        exit 1
    }
}
