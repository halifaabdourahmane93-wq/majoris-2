# MAJORIS 2.0 — Windows 10/11 PowerShell 24/7 Installer
$ErrorActionPreference = "Stop"
$InstallDir = "$env:USERPROFILE\.majoris-2"
$Port = if ($env:MAJORIS_PORT) { $env:MAJORIS_PORT } else { "7777" }

Write-Host "Installing MAJORIS 2.0 Autonomous J.A.R.V.I.S. Local AI OS..." -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js 20+ is required. Install via: winget install OpenJS.NodeJS.LTS"
}

if (Test-Path "$InstallDir\.git") {
  git -C $InstallDir pull --ff-only
} else {
  git clone --depth=1 https://github.com/halifaabdourahmane93-wq/majoris-2.git $InstallDir
}

$NodeExe = (Get-Command node).Source
$Action = New-ScheduledTaskAction -Execute $NodeExe -Argument "`"$InstallDir\cli.mjs`" start --port $Port"
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName "Majoris2Daemon" -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Start-ScheduledTask -TaskName "Majoris2Daemon"

Write-Host "MAJORIS 2.0 installed & running 24/7 at http://127.0.0.1:$Port" -ForegroundColor Green
