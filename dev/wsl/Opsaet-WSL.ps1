<#
.SYNOPSIS
  Sætter WSL2 + Debian op som lokalt test-/udviklingsmiljø for BirdNET-Pi.

.DESCRIPTION
  Kør i Windows PowerShell. Scriptet kan køres flere gange; det springer over
  det, der allerede er gjort.

   1. Installerer WSL og Debian, hvis de mangler (kræver administrator og
      måske en genstart af PC'en; kør så scriptet igen bagefter).
   2. Slår systemd til i Debian (/etc/wsl.conf) og giver din Linux-bruger
      passwordless sudo, som BirdNET-Pi-installeren kræver.
   3. Kloner repoet til ~/BirdNET-Pi i Linux-filsystemet og kører
      dev/wsl/install-dev.sh (springes over med -SkipInstall).

  Scriptet skriver ingen personlige oplysninger nogen steder.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\Opsaet-WSL.ps1

.EXAMPLE
  .\Opsaet-WSL.ps1 -Branch min-feature-branch
#>
[CmdletBinding()]
param(
    [string]$Distro = 'Debian',
    [string]$RepoUrl = 'https://github.com/KiNyAN/BirdNET-Pi.git',
    [string]$Branch = 'main',
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
# Få wsl.exe til at skrive UTF-8 i stedet for UTF-16
$env:WSL_UTF8 = '1'
# Vis æ/ø/å korrekt, når Linux-output skrives i Windows-konsollen
[Console]::OutputEncoding = [Text.Encoding]::UTF8

function Info([string]$m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Warn([string]$m) { Write-Host "Advarsel: $m" -ForegroundColor Yellow }
function Fail([string]$m) { Write-Host "Fejl: $m" -ForegroundColor Red; exit 1 }

function Test-Admin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-Distros {
    $out = & wsl.exe --list --quiet 2>$null
    if ($LASTEXITCODE -ne 0) { return @() }
    @($out | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ })
}

# Kører et bash-script inde i distroen. Scriptet sendes base64-kodet, så
# PowerShell ikke ødelægger citationstegn, og gemmes i en fil først, så
# kommandoer i scriptet ikke spiser scriptets egen stdin.
function Invoke-WslScript([string]$Script, [string]$User = '') {
    $clean = $Script -replace "`r", ''
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($clean))
    $f = "/tmp/birdnet-opsaet-$([guid]::NewGuid().ToString('N')).sh"
    $cmd = "echo $b64 | base64 -d > $f && bash $f; rc=`$?; rm -f $f; exit `$rc"
    $wslArgs = @('-d', $Distro)
    if ($User) { $wslArgs += @('-u', $User) }
    $wslArgs += @('--cd', '~', '--', 'bash', '-c', $cmd)
    & wsl.exe @wslArgs | Out-Host
    return $LASTEXITCODE
}

# --- 1. WSL og Debian ---------------------------------------------------------
Info 'Tjekker WSL'
& wsl.exe --status *> $null
$wslOk = ($LASTEXITCODE -eq 0)

if (-not $wslOk -or -not ((Get-Distros) -contains $Distro)) {
    if (-not (Test-Admin)) {
        Fail "WSL eller $Distro mangler. Åbn PowerShell som administrator og kør scriptet igen."
    }
    Info "Installerer WSL og $Distro (der bliver bedt om et Linux-brugernavn og en adgangskode)"
    & wsl.exe --install -d $Distro
    if (-not ((Get-Distros) -contains $Distro)) {
        Warn 'Windows skal formentlig genstartes for at gøre WSL færdig.'
        Warn 'Genstart PC''en, og kør derefter dette script igen.'
        exit 0
    }
}

$kernel = (& wsl.exe -d $Distro -- uname -r | Out-String).Trim()
if ($kernel -notmatch 'WSL2') {
    Info "Konverterer $Distro til WSL2"
    & wsl.exe --set-version $Distro 2
}

$linuxUser = (& wsl.exe -d $Distro -- whoami | Out-String).Trim()
if (-not $linuxUser -or $linuxUser -eq 'root') {
    Fail "Debian har ingen almindelig bruger endnu. Kør 'wsl -d $Distro', opret brugeren, luk vinduet og kør scriptet igen."
}
Info "Linux-bruger: $linuxUser"

# --- 2. systemd og passwordless sudo -----------------------------------------
Info 'Slår systemd og passwordless sudo til'
$rootScript = @"
set -e
U='$linuxUser'
if ! command -v sudo >/dev/null; then
  apt-get update -qq && apt-get install -y -qq sudo
fi
usermod -aG sudo "`$U"
echo "`$U ALL=(ALL) NOPASSWD: ALL" > "/etc/sudoers.d/010_`$U-nopasswd"
chmod 0440 "/etc/sudoers.d/010_`$U-nopasswd"
visudo -cq
if ! grep -qE '^[[:space:]]*systemd[[:space:]]*=[[:space:]]*true' /etc/wsl.conf 2>/dev/null; then
  touch /etc/wsl.conf
  cp /etc/wsl.conf /etc/wsl.conf.bak
  sed -i '/^[[:space:]]*systemd[[:space:]]*=/d' /etc/wsl.conf
  if grep -q '^\[boot\]' /etc/wsl.conf; then
    sed -i '/^\[boot\]/a systemd=true' /etc/wsl.conf
  else
    printf '\n[boot]\nsystemd=true\n' >> /etc/wsl.conf
  fi
  echo 'systemd slået til i /etc/wsl.conf'
fi
"@
if ((Invoke-WslScript $rootScript 'root') -ne 0) { Fail 'Kunne ikke sætte systemd/sudo op.' }

$pid1 = (& wsl.exe -d $Distro -- cat /proc/1/comm | Out-String).Trim()
if ($pid1 -ne 'systemd') {
    Info "Genstarter $Distro så systemd starter"
    & wsl.exe --terminate $Distro | Out-Null
    $pid1 = (& wsl.exe -d $Distro -- cat /proc/1/comm | Out-String).Trim()
    if ($pid1 -ne 'systemd') {
        Warn 'systemd kører stadig ikke. Lukker hele WSL ned (wsl --shutdown) og prøver igen.'
        & wsl.exe --shutdown | Out-Null
        $pid1 = (& wsl.exe -d $Distro -- cat /proc/1/comm | Out-String).Trim()
    }
    if ($pid1 -ne 'systemd') { Fail 'systemd kører ikke i Debian. Se fejlfinding i docs/lokalt-testmiljo-wsl.md.' }
}
Info 'systemd kører'

if ($SkipInstall) {
    Info 'Færdig (-SkipInstall). Installer BirdNET-Pi senere med ~/BirdNET-Pi/dev/wsl/install-dev.sh i Debian.'
    exit 0
}

# --- 3. Klon repoet og installer BirdNET-Pi -----------------------------------
Info "Kloner $RepoUrl ($Branch) til ~/BirdNET-Pi og installerer BirdNET-Pi"
$userScript = @"
set -e
sudo apt-get update -qq
sudo apt-get install -y -qq git ca-certificates >/dev/null
if [ -d ~/BirdNET-Pi/.git ]; then
  echo '~/BirdNET-Pi findes allerede; bruger den som den er.'
else
  git clone -b '$Branch' '$RepoUrl' ~/BirdNET-Pi
fi
[ -x ~/BirdNET-Pi/dev/wsl/install-dev.sh ] || { echo 'dev/wsl/install-dev.sh findes ikke på den branch.'; exit 1; }
~/BirdNET-Pi/dev/wsl/install-dev.sh
"@
if ((Invoke-WslScript $userScript) -ne 0) { Fail 'Installationen fejlede. Se loggen i ~/birdnet-install-logs i Debian.' }

Info "Genstarter $Distro én gang, så alle services starter rent"
& wsl.exe --terminate $Distro | Out-Null

Write-Host ''
Info 'Færdig!'
Write-Host 'Start testmiljøet med:   .\Start-BirdNET-WSL.ps1'
Write-Host 'Webinterface:            http://localhost/'
Write-Host 'Vejledning:              docs/lokalt-testmiljo-wsl.md'
