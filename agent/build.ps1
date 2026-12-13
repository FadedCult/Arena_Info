param(
    [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

Write-Host "Creating virtual environment..."
& $Python -m venv .venv
$venvPython = Join-Path $root ".venv\Scripts\python.exe"
& $venvPython -m pip install --upgrade pip
& $venvPython -m pip install -r requirements.txt pyinstaller

Write-Host "Building ArenaAgent.exe..."
& $venvPython -m PyInstaller --noconfirm --clean --onefile --windowed --name ArenaAgent --paths $root --collect-all pynvml --hidden-import win32com.client --hidden-import wmi --hidden-import mss.windows --hidden-import arena_agent.session_bridge --hidden-import arena_agent.session_helper main.py

New-Item -ItemType Directory -Force -Path (Join-Path $root "dist") | Out-Null
Write-Host ""
Write-Host "Built: $root\dist\ArenaAgent.exe" -ForegroundColor Green
Write-Host "The admin server serves it at /install/agent.exe"
