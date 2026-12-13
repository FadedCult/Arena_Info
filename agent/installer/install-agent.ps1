param(
    [Parameter(Mandatory = $true)][string]$Server,
    [Parameter(Mandatory = $true)][string]$Key,
    [string]$InstallDir = "$env:ProgramData\ArenaInfo\Agent",
    [string]$Name = "",
    [int]$SessionPort = 17011,
    [switch]$NoSetup
)

$ErrorActionPreference = "Stop"
$Server = $Server.TrimEnd("/")
$TaskName = "ArenaInfoAgent"
$SessionTaskName = "ArenaInfoAgentSession"
$LogFile = Join-Path $env:ProgramData "ArenaInfo\install.log"

function Write-Log([string]$Message) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message"
    Write-Host $line
    try {
        New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null
        Add-Content -Path $LogFile -Value $line -Encoding UTF8
    } catch {}
}

function Test-Admin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Admin)) {
    throw "Установка агента требует прав администратора. Запустите PowerShell от имени администратора."
}

Write-Log "Arena Info agent installation started"
Write-Log "Server: $Server"
Write-Log "InstallDir: $InstallDir"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null

$exePath = Join-Path $InstallDir "ArenaAgent.exe"
$downloaded = $false

try {
    Write-Log "Downloading ArenaAgent.exe"
    Invoke-WebRequest -UseBasicParsing -Uri "$Server/install/agent.exe" -OutFile $exePath -TimeoutSec 60
    if (Test-Path $exePath) {
        $bytes = [System.IO.File]::ReadAllBytes($exePath)
        $downloaded = $bytes.Length -gt 1024 -and $bytes[0] -eq 0x4D -and $bytes[1] -eq 0x5A
    }
} catch {
    Write-Log "EXE download failed: $($_.Exception.Message)"
    $downloaded = $false
}

if (-not $downloaded) {
    if (Test-Path $exePath) { Remove-Item -Force $exePath -ErrorAction SilentlyContinue }
    Write-Log "Falling back to source package"
    $zipPath = Join-Path $env:TEMP "arena-agent.zip"
    Invoke-WebRequest -UseBasicParsing -Uri "$Server/install/agent.zip" -OutFile $zipPath -TimeoutSec 60
    $extractDir = Join-Path $InstallDir "source"
    if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    $foundExe = Get-ChildItem -Path $extractDir -Recurse -Filter "ArenaAgent.exe" | Select-Object -First 1
    if ($foundExe) {
        Copy-Item $foundExe.FullName $exePath -Force
        $downloaded = $true
    }
}
if (-not $downloaded -and (Test-Path $exePath)) {
    Remove-Item -Force $exePath -ErrorAction SilentlyContinue
}

$sensorPath = Join-Path $InstallDir "ArenaSensors.exe"
try {
    Write-Log "Downloading ArenaSensors.exe"
    Invoke-WebRequest -UseBasicParsing -Uri "$Server/install/sensors.exe" -OutFile $sensorPath -TimeoutSec 120
    $sensorBytes = [System.IO.File]::ReadAllBytes($sensorPath)
    if ($sensorBytes.Length -lt 1024 -or $sensorBytes[0] -ne 0x4D -or $sensorBytes[1] -ne 0x5A) {
        Remove-Item -Force $sensorPath -ErrorAction SilentlyContinue
        Write-Log "ArenaSensors.exe is not a valid PE file; sensor helper disabled"
    }
} catch {
    Remove-Item -Force $sensorPath -ErrorAction SilentlyContinue
    Write-Log "ArenaSensors.exe not available; falling back to built-in sensors: $($_.Exception.Message)"
}

# Ryzen CPU temperature and package power need the PawnIO kernel driver.
$pawnioKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO"
$pawnioVersion = $null
try { $pawnioVersion = (Get-ItemProperty -Path $pawnioKey -ErrorAction Stop).DisplayVersion } catch {}
$pawnioReady = $false
if ($pawnioVersion) {
    try { $pawnioReady = [version]$pawnioVersion -ge [version]"2.0.0" } catch {}
}
if (-not $pawnioReady) {
    $pawnioSetup = Join-Path $env:TEMP "PawnIO_setup.exe"
    try {
        Write-Log "Downloading PawnIO driver installer"
        Invoke-WebRequest -UseBasicParsing -Uri "$Server/install/pawnio.exe" -OutFile $pawnioSetup -TimeoutSec 120
        $pawnioBytes = [System.IO.File]::ReadAllBytes($pawnioSetup)
        if ($pawnioBytes.Length -gt 1024 -and $pawnioBytes[0] -eq 0x4D -and $pawnioBytes[1] -eq 0x5A) {
            Write-Log "Installing PawnIO driver"
            $pawnio = Start-Process -FilePath $pawnioSetup -ArgumentList "-install" -Wait -PassThru
            Write-Log "PawnIO installer exited with code $($pawnio.ExitCode)"
        } else {
            Write-Log "PawnIO installer is not a valid PE file; skipped"
        }
    } catch {
        Write-Log "PawnIO installation skipped: $($_.Exception.Message)"
    } finally {
        Remove-Item -Force $pawnioSetup -ErrorAction SilentlyContinue
    }
} else {
    Write-Log "PawnIO already installed: $pawnioVersion"
}

$runTarget = $exePath
$setupTarget = $exePath
if (-not (Test-Path $exePath)) {
    $python = Get-Command python.exe -ErrorAction SilentlyContinue
    if (-not $python) { $python = Get-Command py.exe -ErrorAction SilentlyContinue }
    if (-not $python) {
        throw "ArenaAgent.exe не найден на сервере, а Python не установлен. Соберите агент командой agent\build.ps1 или установите Python 3.11+."
    }
    $sourceDir = Join-Path $InstallDir "source\agent"
    if (-not (Test-Path $sourceDir)) { $sourceDir = Join-Path $InstallDir "source" }
    $requirements = Join-Path $sourceDir "requirements.txt"
    if (Test-Path $requirements) {
        Write-Log "Installing Python dependencies"
        try {
            & $python.Source -m pip install --disable-pip-version-check -r $requirements | Out-Null
        } catch {
            Write-Log "pip install skipped: $($_.Exception.Message)"
        }
    }
    $setupLauncher = Join-Path $InstallDir "run-agent-setup.cmd"
    @"
@echo off
cd /d "$sourceDir"
"$($python.Source)" -m arena_agent %*
"@ | Set-Content -Path $setupLauncher -Encoding ASCII
    $setupTarget = $setupLauncher

    $launcher = Join-Path $InstallDir "run-agent.cmd"
    $pythonExe = $python.Source
    $pythonw = Join-Path (Split-Path $pythonExe) "pythonw.exe"
    if (Test-Path $pythonw) { $pythonExe = $pythonw }
    @"
@echo off
cd /d "$sourceDir"
"$pythonExe" -m arena_agent %*
"@ | Set-Content -Path $launcher -Encoding ASCII
    $runTarget = $launcher
}

$bootstrap = @{
    server = $Server
    key = $Key
    name = $Name
    first_run_done = $false
    session_port = $SessionPort
} | ConvertTo-Json
Set-Content -Path (Join-Path $InstallDir "bootstrap.json") -Value $bootstrap -Encoding UTF8

# Only SYSTEM, Administrators and the interactive user may touch the agent files.
try {
    & icacls.exe $InstallDir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "$($env:USERDOMAIN)\$($env:USERNAME):(OI)(CI)M" | Out-Null
} catch {
    Write-Log "ACL setup skipped: $($_.Exception.Message)"
}

Write-Log "Registering system agent task $TaskName"
try {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Out-Null
    Stop-ScheduledTask -TaskName $SessionTaskName -ErrorAction SilentlyContinue | Out-Null
} catch {}

if ($runTarget -like "*.cmd") {
    $coreAction = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$runTarget`" --headless --session-port $SessionPort" -WorkingDirectory $InstallDir
    $sessionAction = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$runTarget`" --session-helper" -WorkingDirectory $InstallDir
} else {
    $coreAction = New-ScheduledTaskAction -Execute $runTarget -Argument "--headless --session-port $SessionPort" -WorkingDirectory $InstallDir
    $sessionAction = New-ScheduledTaskAction -Execute $runTarget -Argument "--session-helper" -WorkingDirectory $InstallDir
}

# Core task runs as SYSTEM at boot, so monitoring survives logoff and SmartShell relog.
$coreTrigger = New-ScheduledTaskTrigger -AtStartup
$corePrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$coreSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $coreAction -Trigger $coreTrigger -Principal $corePrincipal -Settings $coreSettings -Force | Out-Null

# Screen capture and input must run inside the logged-in Windows session.
# A failure here must not prevent the system agent from starting.
try {
    $sessionTrigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $sessionPrincipal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
    $sessionSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $SessionTaskName -Action $sessionAction -Trigger $sessionTrigger -Principal $sessionPrincipal -Settings $sessionSettings -Force | Out-Null
} catch {
    Write-Log "Session helper task skipped: $($_.Exception.Message)"
}

if (-not $NoSetup) {
    Write-Log "Launching first-run setup"
    try {
        if ($setupTarget -like "*.cmd") {
            $nameArg = if ($Name) { " --name `"$Name`"" } else { "" }
            $argLine = "/c `"$setupTarget`" --server `"$Server`" --key `"$Key`"$nameArg --setup"
            $setup = Start-Process -FilePath "cmd.exe" -ArgumentList $argLine -Wait -PassThru
        } else {
            $setupArgs = "--server `"$Server`" --key `"$Key`" --setup"
            if ($Name) { $setupArgs += " --name `"$Name`"" }
            $setup = Start-Process -FilePath $setupTarget -ArgumentList $setupArgs -Wait -PassThru
        }
        if ($setup.ExitCode -ne 0) {
            Write-Log "Setup window exited with code $($setup.ExitCode)"
        }
    } catch {
        Write-Log "Setup window skipped: $($_.Exception.Message)"
    }
}

Write-Log "Starting system agent and interactive session"
Start-ScheduledTask -TaskName $TaskName
try {
    Start-ScheduledTask -TaskName $SessionTaskName
} catch {
    Write-Log "Session helper will start at next user logon: $($_.Exception.Message)"
}
Write-Log "Arena Info agent installed successfully"
Write-Host ""
Write-Host "Arena Info agent installed." -ForegroundColor Green
Write-Host "The system agent starts at boot and reconnects automatically after SmartShell relog."
