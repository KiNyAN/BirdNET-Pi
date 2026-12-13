<#
.SYNOPSIS
  Starter det lokale BirdNET-Pi-testmiljø i WSL og holder det kørende.

.DESCRIPTION
  WSL lukker Debian ned kort tid efter, at det sidste terminalvindue er lukket,
  også selvom systemd-services kører. Scriptet starter derfor en skjult
  baggrundsproces, der holder Debian i live, og åbner webinterfacet.

  Stop igen med:  .\Start-BirdNET-WSL.ps1 -Stop
#>
[CmdletBinding()]
param(
    [string]$Distro = 'Debian',
    [switch]$Stop,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$env:WSL_UTF8 = '1'
# Vis æ/ø/å korrekt, når Linux-output skrives i Windows-konsollen
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$marker = 'birdnet-keepalive'

function Get-KeepAlive {
    Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" |
        Where-Object { $_.CommandLine -like "*$marker*" -and $_.CommandLine -like "*-d $Distro*" }
}

if ($Stop) {
    Get-KeepAlive | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    & wsl.exe --terminate $Distro | Out-Null
    Write-Host "==> $Distro er stoppet" -ForegroundColor Cyan
    exit 0
}

if (-not (Get-KeepAlive)) {
    Write-Host "==> Starter $Distro i baggrunden" -ForegroundColor Cyan
    # 'exec -a' giver processen et genkendeligt navn, så -Stop kan finde den
    Start-Process -WindowStyle Hidden -FilePath 'wsl.exe' `
        -ArgumentList "-d $Distro -- bash -c `"exec -a $marker sleep infinity`""
}

# Vent på at webserveren svarer
$ok = $false
for ($i = 0; $i -lt 60; $i++) {
    try {
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri 'http://localhost/' | Out-Null
        $ok = $true; break
    } catch {
        Start-Sleep -Seconds 2
    }
}

if ($ok) {
    Write-Host '==> BirdNET-Pi kører på http://localhost/' -ForegroundColor Cyan
    if (-not $NoBrowser) { Start-Process 'http://localhost/' }
} else {
    Write-Host 'Advarsel: http://localhost/ svarer ikke endnu. Tjek i Debian med: systemctl --failed' -ForegroundColor Yellow
}
