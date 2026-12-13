param(
    [string]$Python = "python",
    [string]$OutputDir = "wheels",
    [int]$PipTimeout = 60,
    [int]$PipRetries = 5
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$output = Join-Path $root $OutputDir
New-Item -ItemType Directory -Force -Path $output | Out-Null

Write-Host "Downloading Windows wheels to $output..."
& $Python -m pip download --dest $output --only-binary=:all: --prefer-binary --disable-pip-version-check --timeout $PipTimeout --retries $PipRetries -r requirements.txt pyinstaller
if ($LASTEXITCODE -ne 0) {
    Write-Warning "Не все пакеты доступны как wheel; повторяю загрузку с исходными архивами."
    & $Python -m pip download --dest $output --prefer-binary --disable-pip-version-check --timeout $PipTimeout --retries $PipRetries -r requirements.txt pyinstaller
}
if ($LASTEXITCODE -ne 0) {
    throw "Не удалось скачать wheel-файлы. Проверьте интернет/PyPI или используйте зеркало."
}

Write-Host ""
Write-Host "Wheels downloaded: $output" -ForegroundColor Green
Write-Host "Copy the whole agent folder (including wheels) to the offline build machine, then run:"
Write-Host "  powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1 -WheelDir agent\wheels"
