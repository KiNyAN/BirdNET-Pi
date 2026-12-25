<#
.SYNOPSIS
  Henter automatisk backup af BirdNET-Pi til denne pc og kan lægge den tilbage.

.DESCRIPTION
  Pi'en laver selv en backup hver nat. Dette script henter det, pc'en mangler:
  databasen med indstillinger og den bedste optagelse af hver art.

    -Opsaet   Sætter det hele op første gang (kan køres igen).
    -Gendan   Lægger en backup tilbage på Pi'en, f.eks. efter et nyt SD-kort.
    -Fjern    Stopper den automatiske hentning. Hentede filer bliver liggende.
    (intet)   Henter nu. Det er det, den planlagte opgave kører.

  Se docs/backup.md i repoet.

  Backuppen indeholder adgangskoder og stationens placering. Læg den ikke i en
  mappe, som du deler med andre.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\FuglePi-Backup.ps1 -Opsaet
#>
[CmdletBinding(DefaultParameterSetName = 'Hent')]
param(
    [Parameter(ParameterSetName = 'Opsaet', Mandatory = $true)][switch]$Opsaet,
    [Parameter(ParameterSetName = 'Gendan', Mandatory = $true)][switch]$Gendan,
    [Parameter(ParameterSetName = 'Fjern', Mandatory = $true)][switch]$Fjern,
    # SSH-adresse på Pi'en, f.eks. bruger@fugle-pi.local
    [Parameter(ParameterSetName = 'Opsaet')][string]$Pi = '',
    # Hvor backuppen skal ligge på pc'en
    [Parameter(ParameterSetName = 'Opsaet')][string]$Mappe = (Join-Path $env:USERPROFILE 'FuglePi-backup'),
    # Læg kun database og optagelser tilbage, ikke indstillinger og artslister
    [Parameter(ParameterSetName = 'Gendan')][switch]$UdenIndstillinger
)

$ErrorActionPreference = 'Stop'
$taskName = 'FuglePi-backup'
$keyFile = Join-Path (Join-Path $env:USERPROFILE '.ssh') 'fuglepi_backup'
$keepNewest = 7
$keepMonths = 12

function Info([string]$m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Warn([string]$m) { Write-Host "Advarsel: $m" -ForegroundColor Yellow }

# Windows' egne udgaver, også hvis f.eks. Git har lagt andre i PATH
function Find-Tool([string]$Name, [string]$Folder) {
    if ($env:SystemRoot) {
        $path = Join-Path $env:SystemRoot "System32\$Folder$Name.exe"
        if (Test-Path -LiteralPath $path) { return $path }
    }
    $found = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) {
        throw "Fandt ikke $Name. Installér 'OpenSSH-klient' under Indstillinger > System > Valgfrie funktioner."
    }
    $found.Source
}

# Kører et program skjult. PowerShell 5.1 ødelægger binære data i pipes, så output kopieres direkte til filen.
function Invoke-Tool([string]$Exe, [string]$Arguments, [string]$OutFile, [string]$WorkDir) {
    $info = New-Object Diagnostics.ProcessStartInfo $Exe, $Arguments
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    if ($WorkDir) { $info.WorkingDirectory = $WorkDir }
    $process = [Diagnostics.Process]::Start($info)
    $process.StandardInput.Close()
    $errors = $process.StandardError.ReadToEndAsync()
    if ($OutFile) {
        $file = [IO.File]::Create($OutFile)
        try { $process.StandardOutput.BaseStream.CopyTo($file) } finally { $file.Close() }
    } else {
        $null = $process.StandardOutput.ReadToEnd()
    }
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        throw "$([IO.Path]::GetFileNameWithoutExtension($Exe)) fejlede: $($errors.Result.Trim())"
    }
}

function Invoke-Pi([string]$HostName, [string]$Command, [string]$OutFile) {
    $options = '-o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=4'
    Invoke-Tool (Find-Tool 'ssh' 'OpenSSH\') "-i `"$keyFile`" $options $HostName $Command" $OutFile ''
}

function Get-Sha256([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

# Samme korte navn, som Pi'en bruger under overførslen (clip_id i scripts/pi_backup.py)
function Get-ClipId([string]$RelativePath) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $hash = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($RelativePath)) } finally { $sha.Dispose() }
    ([BitConverter]::ToString($hash) -replace '-', '').Substring(0, 16).ToLowerInvariant()
}

function Get-Config([string]$Folder) {
    $file = Join-Path $Folder 'opsaetning.json'
    if (-not (Test-Path -LiteralPath $file)) {
        throw 'Backup er ikke sat op her. Kør scriptet med -Opsaet, eller kør det fra backupmappen.'
    }
    [IO.File]::ReadAllText($file) | ConvertFrom-Json
}

function New-TempFolder([string]$Folder) {
    $path = Join-Path $Folder ('.tmp-' + [guid]::NewGuid().ToString('N'))
    (New-Item -ItemType Directory -Path $path).FullName
}

# Henter filer med de givne id'er og kontrollerer dem, før de får deres rigtige navn
function Receive-Files([string]$HostName, [object[]]$Files, [string]$Temp) {
    $archive = Join-Path $Temp 'hentet.tar'
    Invoke-Pi $HostName ('get ' + (@($Files | ForEach-Object { $_.id }) -join ' ')) $archive
    Invoke-Tool (Find-Tool 'tar' '') '-xf hentet.tar' '' $Temp
    foreach ($file in $Files) {
        $received = Join-Path $Temp $file.id
        if (-not (Test-Path -LiteralPath $received)) { continue }   # slettet på Pi'en imens
        if ((Get-Sha256 $received) -ne $file.sha256) { throw "Filen $($file.target) blev beskadiget under overførslen." }
        $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $file.target)
        Move-Item -LiteralPath $received -Destination $file.target -Force
    }
    Remove-Item -LiteralPath $archive
}

# Gemmer de nyeste backups og én for hver af de seneste måneder. For hver måned gemmes den største,
# så en tom database efter et nyt SD-kort ikke fortrænger den gode kopi.
function Remove-OldBackups([string]$Folder) {
    $all = @(Get-ChildItem -LiteralPath $Folder -Filter 'birdnet-*.tar.gz' | Sort-Object Name -Descending)
    $keep = @($all | Select-Object -First $keepNewest | ForEach-Object { $_.Name })
    $months = @($all | Group-Object { $_.Name.Substring(8, 7) } | Sort-Object Name -Descending | Select-Object -First $keepMonths)
    foreach ($month in $months) {
        $keep += ($month.Group | Sort-Object Length, Name -Descending | Select-Object -First 1).Name
    }
    $all | Where-Object { $keep -notcontains $_.Name } | ForEach-Object { Remove-Item -LiteralPath $_.FullName }
}

function Receive-Backup([string]$Folder) {
    $piHost = (Get-Config $Folder).pi
    $temp = New-TempFolder $Folder
    try {
        $manifestFile = Join-Path $temp 'manifest.json'
        Invoke-Pi $piHost 'manifest' $manifestFile
        $manifest = [IO.File]::ReadAllText($manifestFile) | ConvertFrom-Json
        if ($manifest.version -ne 1) { throw 'Pi''en bruger en nyere backupversion. Hent en ny udgave af dette script.' }

        $databases = Join-Path $Folder 'databaser'
        $null = New-Item -ItemType Directory -Force -Path $databases
        $latest = $null
        $newBackups = 0
        foreach ($backup in $manifest.backups) {
            if ($backup.name -notmatch '^birdnet-\d{4}-\d{2}-\d{2}\.tar\.gz$') { throw 'Uventet filnavn fra Pi''en.' }
            $target = Join-Path $databases $backup.name
            if (-not (Test-Path -LiteralPath $target) -or (Get-Sha256 $target) -ne $backup.sha256) {
                Receive-Files $piHost @([pscustomobject]@{ id = $backup.name; sha256 = $backup.sha256; target = $target }) $temp
                $newBackups++
            }
            $latest = $backup.name
        }
        if (-not $latest) { throw 'Pi''en har ikke lavet nogen backup endnu.' }
        if (-not (Test-Path -LiteralPath (Join-Path $databases $latest))) { throw 'Den nyeste backup kom ikke med.' }

        $missing = @()
        foreach ($recording in $manifest.recordings) {
            if ($recording.id -notmatch '^[0-9a-f]{16}$' -or $recording.path -notmatch '^\d{4}-\d{2}-\d{2}/[^/\\:]+/[^/\\:]+$' -or
                $recording.path -match '/\.\.(/|$)') { throw 'Uventet filnavn fra Pi''en.' }
            $target = Join-Path $Folder 'optagelser'
            foreach ($part in $recording.path.Split('/')) { $target = Join-Path $target $part }
            if ((Test-Path -LiteralPath $target) -and (Get-Item -LiteralPath $target).Length -eq $recording.size) { continue }
            $missing += [pscustomobject]@{ id = $recording.id; sha256 = $recording.sha256; target = $target }
        }
        for ($i = 0; $i -lt $missing.Count; $i += 40) {
            Receive-Files $piHost @($missing[$i..([Math]::Min($i + 39, $missing.Count - 1))]) $temp
        }

        Remove-OldBackups $databases
        # Fortæller Pi'en, at backuppen er hentet og kontrolleret, så dashboardet kan vise det
        Invoke-Pi $piHost "done $latest" ''
        "$newBackups nye databasekopier og $($missing.Count) nye filer med optagelser. Nyeste backup: $latest"
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}

function Write-Log([string]$Folder, [string]$Text) {
    $file = Join-Path $Folder 'log.txt'
    $lines = @()
    if (Test-Path -LiteralPath $file) { $lines = @(Get-Content -LiteralPath $file -Encoding UTF8 -Tail 499) }
    $lines += "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $Text"
    Set-Content -LiteralPath $file -Value $lines -Encoding UTF8
}

function Invoke-Fetch([string]$Folder) {
    try {
        $result = Receive-Backup $Folder
        Write-Log $Folder "OK: $result"
        Info $result
    } catch {
        Write-Log $Folder "FEJL: $($_.Exception.Message)"
        throw
    }
}

function Register-FetchTask([string]$Script) {
    # conhost --headless undgår, at et sort vindue blinker frem ved hver kørsel
    $action = New-ScheduledTaskAction -Execute 'conhost.exe' `
        -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$Script`""
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
        -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    $repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Hours 3)
    $logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $logon.Delay = 'PT2M'   # giver Wi-Fi tid til at komme på
    try {
        $null = Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Trigger $logon, $repeat -Force
    } catch {
        # Nogle pc'er kræver administrator for at starte ved logon. Hver 3. time er nok i sig selv.
        $null = Register-ScheduledTask -TaskName $taskName -Action $action -Settings $settings -Trigger $repeat -Force
        Warn 'Kunne ikke starte hentningen ved logon. Den kører i stedet kun hver 3. time.'
    }
}

function Install-Backup {
    $ssh = Find-Tool 'ssh' 'OpenSSH\'
    $null = Find-Tool 'tar' ''
    if (-not $Pi) { $Pi = (Read-Host 'SSH-adresse på Pi''en (bruger@navn, f.eks. pi@fugle-pi.local)').Trim() }
    if ($Pi -notmatch '^[A-Za-z0-9_][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.:-]*$') { throw 'Adressen skal have formen bruger@navn.' }

    if (-not (Test-Path -LiteralPath $keyFile)) {
        Info 'Laver en SSH-nøgle, der kun bruges til backup'
        $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $keyFile)
        Invoke-Tool (Find-Tool 'ssh-keygen' 'OpenSSH\') "-q -t ed25519 -N `"`" -C fuglepi-backup -f `"$keyFile`"" '' ''
    }
    $publicKey = [IO.File]::ReadAllText("$keyFile.pub").Trim()

    Info 'Slår den natlige backup til på Pi''en. Skriv Pi''ens adgangskode, hvis der bliver spurgt.'
    & $ssh -o StrictHostKeyChecking=accept-new $Pi "bash ~/BirdNET-Pi/scripts/install_pi_backup.sh --add-key '$publicKey'"
    if ($LASTEXITCODE -ne 0) {
        throw ("Opsætningen på Pi'en fejlede. Mangler filen install_pi_backup.sh, så opdatér BirdNET-Pi først. " +
            "Har Pi'en fået nyt SD-kort, så kør: ssh-keygen -R $($Pi.Split('@')[1])")
    }

    $folder = (New-Item -ItemType Directory -Force -Path $Mappe).FullName
    $script = Join-Path $folder 'FuglePi-Backup.ps1'
    if ($PSCommandPath -ne $script) { Copy-Item -LiteralPath $PSCommandPath -Destination $script -Force }
    [IO.File]::WriteAllText((Join-Path $folder 'opsaetning.json'), (@{ pi = $Pi } | ConvertTo-Json))

    Info 'Henter den første backup'
    Invoke-Fetch $folder

    Info 'Sætter automatisk hentning op'
    Register-FetchTask $script
    $log = Join-Path $folder 'log.txt'
    $before = (Get-Item -LiteralPath $log).LastWriteTimeUtc
    Start-ScheduledTask -TaskName $taskName
    for ($i = 0; $i -lt 60 -and (Get-Item -LiteralPath $log).LastWriteTimeUtc -eq $before; $i++) { Start-Sleep -Seconds 2 }
    $last = Get-Content -LiteralPath $log -Encoding UTF8 -Tail 1
    if ((Get-Item -LiteralPath $log).LastWriteTimeUtc -eq $before) {
        Warn "Den planlagte opgave '$taskName' svarede ikke. Åbn Opgavestyring (Task Scheduler), og se dens status."
    } elseif ($last -match 'FEJL: ') {
        Warn "Den planlagte opgave kørte, men fejlede: $last"
    } else {
        Info "Færdig. Backuppen ligger i $folder og hentes automatisk fra nu af."
    }
}

function Restore-Backup([string]$Folder) {
    $piHost = (Get-Config $Folder).pi
    $backups = @(Get-ChildItem -LiteralPath (Join-Path $Folder 'databaser') -Filter 'birdnet-*.tar.gz' | Sort-Object Name -Descending)
    if ($backups.Count -eq 0) { throw 'Der er ingen backup at lægge tilbage.' }
    # Den største er normalt den mest komplette. Den nyeste kan være tom, hvis Pi'en lige er geninstalleret.
    $suggested = 0
    for ($i = 1; $i -lt $backups.Count; $i++) { if ($backups[$i].Length -gt $backups[$suggested].Length) { $suggested = $i } }
    for ($i = 0; $i -lt $backups.Count; $i++) {
        Write-Host ('{0,3}  {1}  {2,8:N0} KB' -f ($i + 1), $backups[$i].Name.Substring(8, 10), ($backups[$i].Length / 1KB))
    }
    $answer = Read-Host "Hvilken backup skal lægges tilbage? (Enter = $($suggested + 1), den mest komplette)"
    $chosen = $suggested
    if ($answer) {
        if ($answer -notmatch '^\d{1,3}$' -or [int]$answer -lt 1 -or [int]$answer -gt $backups.Count) { throw 'Ugyldigt valg.' }
        $chosen = [int]$answer - 1
    }
    Warn "Databasen på $piHost bliver erstattet. Den nuværende gemmes på Pi'en som birds.db.before-restore."
    if ((Read-Host 'Skriv JA for at fortsætte') -ne 'JA') { throw 'Afbrudt. Intet er ændret.' }

    $temp = New-TempFolder $Folder
    try {
        $content = (New-Item -ItemType Directory -Path (Join-Path $temp 'indhold')).FullName
        Copy-Item -LiteralPath $backups[$chosen].FullName -Destination $content
        $recordings = Join-Path $Folder 'optagelser'
        if (Test-Path -LiteralPath $recordings) {
            $root = (Get-Item -LiteralPath $recordings).FullName
            foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -File) {
                $relative = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
                Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $content (Get-ClipId $relative))
            }
        }
        Invoke-Tool (Find-Tool 'tar' '') '-cf birdnet-gendan.tar -C indhold .' '' $temp

        $options = @('-o', 'StrictHostKeyChecking=accept-new')
        Info 'Sender backuppen til Pi''en. Skriv Pi''ens adgangskode, når der bliver spurgt (to gange).'
        Push-Location -LiteralPath $temp
        try { & (Find-Tool 'scp' 'OpenSSH\') @options birdnet-gendan.tar "${piHost}:birdnet-gendan.tar" } finally { Pop-Location }
        if ($LASTEXITCODE -ne 0) {
            throw "Kunne ikke sende backuppen. Har Pi'en fået nyt SD-kort, så kør først: ssh-keygen -R $($piHost.Split('@')[1])"
        }
        $extra = ''
        if ($UdenIndstillinger) { $extra = ' --no-settings' }
        & (Find-Tool 'ssh' 'OpenSSH\') @options $piHost ('python3 ~/BirdNET-Pi/scripts/pi_backup.py restore ~/birdnet-gendan.tar' + $extra +
            '; rc=$?; rm -f ~/birdnet-gendan.tar; exit $rc')
        if ($LASTEXITCODE -ne 0) { throw 'Gendannelsen fejlede. Se beskeden ovenfor.' }
        Info 'Færdig. Backuppen er lagt tilbage, og Pi''en optager igen.'
    } finally {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}

try {
    switch ($PSCmdlet.ParameterSetName) {
        'Opsaet' { Install-Backup }
        'Gendan' { Restore-Backup $PSScriptRoot }
        'Fjern' {
            Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
            Info 'Den automatiske hentning er stoppet. Fjern den på Pi''en med: ~/BirdNET-Pi/scripts/install_pi_backup.sh --remove'
        }
        default { Invoke-Fetch $PSScriptRoot }
    }
} catch {
    Write-Host "Fejl: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
