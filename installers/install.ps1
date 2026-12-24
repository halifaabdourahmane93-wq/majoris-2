# MAJORIS 2.0 — Windows 10/11 PowerShell Installer
# Usage:
#   irm https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.ps1 | iex
#   .\installers\install.ps1 -Uninstall

param(
  [switch]$Uninstall,
  [int]$Port = 7777,
  [string]$InstallDir = "$env:LOCALAPPDATA\majoris-2",
  [string]$DataDir = "$env:USERPROFILE\.majoris"
)

$ErrorActionPreference = "Stop"
$TaskName = "Majoris2Daemon"

if ($Uninstall) {
  Write-Host "Uninstalling MAJORIS 2.0..."
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item -Force -ErrorAction SilentlyContinue "$env:USERPROFILE\.local\bin\majoris.cmd"
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $InstallDir
  Write-Host "MAJORIS 2.0 removed (data preserved at $DataDir)."
  exit 0
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Error "Node.js >= 22 is required. Install Node.js 22+ and re-run."
}
$major = [int](& node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) {
  Write-Error "Node.js >= 22 required (detected $(& node -v))."
}

New-Item -ItemType Directory -Force -Path $InstallDir, $DataDir, "$env:USERPROFILE\.local\bin" | Out-Null

if (Test-Path "$InstallDir\.git") {
  git -C $InstallDir pull --ff-only
} else {
  git clone --depth 1 "https://github.com/halifaabdourahmane93-wq/majoris-2.git" $InstallDir
}

$cmdWrapper = "@echo off`r`n`"$($node.Source)`" `"$InstallDir\cli.mjs`" %*"
Set-Content -Path "$env:USERPROFILE\.local\bin\majoris.cmd" -Value $cmdWrapper -Encoding ASCII

$action = New-ScheduledTaskAction -Execute $node.Source -Argument "`"$InstallDir\cli.mjs`" start --port $Port --data-dir `"$DataDir`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host "MAJORIS 2.0 installed as hidden scheduled task '$TaskName' at http://127.0.0.1:$Port"
