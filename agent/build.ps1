param(
    [string]$Python = "python",
    [string]$PipIndexUrl = "",
    [string]$PipExtraIndexUrl = "",
    [string]$PipTrustedHost = "",
    [string]$WheelDir = "",
    [int]$PipTimeout = 60,
    [int]$PipRetries = 5
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$invocationDir = (Get-Location).Path
Set-Location $root

$venvPython = Join-Path $root ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Write-Host "Creating virtual environment..."
    & $Python -m venv .venv
    if ($LASTEXITCODE -ne 0) {
        throw "Не удалось создать venv. Проверьте Python: $Python"
    }
}

$pipArgs = @(
    "-m", "pip", "install",
    "--disable-pip-version-check",
    "--prefer-binary",
    "--timeout", "$PipTimeout",
    "--retries", "$PipRetries"
)
if ($PipIndexUrl) { $pipArgs += @("--index-url", $PipIndexUrl) }
if ($PipExtraIndexUrl) { $pipArgs += @("--extra-index-url", $PipExtraIndexUrl) }
if ($PipTrustedHost) { $pipArgs += @("--trusted-host", $PipTrustedHost) }
if ($WheelDir) {
    if (-not ([System.IO.Path]::IsPathRooted($WheelDir))) {
        $WheelDir = Join-Path $invocationDir $WheelDir
    }
    $wheelPath = (Resolve-Path -LiteralPath $WheelDir).Path
    if (-not (Test-Path $wheelPath)) {
        throw "Каталог wheel-файлов не найден: $WheelDir"
    }
    $pipArgs += @("--no-index", "--find-links", $wheelPath)
}
$pipArgs += @("-r", (Join-Path $root "requirements.txt"), "pyinstaller")

Write-Host "Installing build dependencies..."
& $venvPython @pipArgs
if ($LASTEXITCODE -ne 0) {
    throw "Не удалось установить зависимости. Проверьте интернет/PyPI или укажите -WheelDir с заранее скачанными wheel-файлами."
}

Write-Host "Building ArenaAgent.exe..."
& $venvPython -m PyInstaller --noconfirm --clean --onefile --windowed --name ArenaAgent --paths $root --collect-all pynvml --hidden-import win32com.client --hidden-import wmi --hidden-import mss.windows --hidden-import pyautogui --hidden-import pyscreeze --hidden-import pymsgbox --hidden-import pytweening --hidden-import mouseinfo --hidden-import arena_agent.session_bridge --hidden-import arena_agent.session_helper main.py
if ($LASTEXITCODE -ne 0) {
    throw "PyInstaller завершился с ошибкой."
}

New-Item -ItemType Directory -Force -Path (Join-Path $root "dist") | Out-Null
Write-Host ""
Write-Host "Built: $root\dist\ArenaAgent.exe" -ForegroundColor Green
Write-Host "The admin server serves it at /install/agent.exe"
