# Lokalt test- og udviklingsmiljø på Windows (WSL2)

Denne vejledning sætter en komplet BirdNET-Pi op på en Windows-PC, så du kan
udvikle og afprøve ændringer uden at røre den Pi, der kører i drift.

Miljøet bruger **WSL2 med Debian** og **samme installer som Pi'en**
(`scripts/install_birdnet.sh`). Forskellene fra Pi'en er:

| Pi'en | Lokalt i WSL |
|---|---|
| Mikrofon via lydkort (`birdnet_recording.service`) | Slået fra. Lyd fødes ind som filer med `feed-audio.sh` |
| Livestream (`livestream.service`) | Slået fra |
| Egne data | Kopi af Pi'ens `birds.db` og lydklip med `sync-from-pi.sh` |
| `https://<pi-navn>.local` | `http://localhost/` |
| BirdWeather/Apprise sat op | Ikke sat op, så testmiljøet aldrig uploader eller sender beskeder |

> **Personlige oplysninger må aldrig i repoet.** Det gælder API-nøgler,
> passwords, Wi-Fi-oplysninger, adresse og koordinater (LATITUDE/LONGITUDE).
> Repoet er offentligt. `birdnet.conf`, `apprise.txt`, `scripts/birds.db` og
> `dev/wsl/dev.env` er i `.gitignore`, og scripts her kopierer aldrig Pi'ens
> `birdnet.conf` eller `apprise.txt`. Bemærk at `birds.db` indeholder
> koordinater for hver detektion: commit den aldrig.

## Forudsætninger

- Windows 10 22H2 eller Windows 11 (Home er fint; Hyper-V er ikke nødvendig).
- Virtualisering slået til i BIOS/UEFI. Står der *Virtualization-based security:
  Running* i Systemoplysninger (`msinfo32`), er den slået til.
- Ca. 10 GB fri diskplads.
- Til datasynk: SSH-adgang til Pi'en.

## Hurtig opsætning (anbefalet)

### 1. Hent opsætningsscriptene

Åbn **PowerShell som administrator** (højreklik på Start → *Terminal (Administrator)*)
og kør:

```powershell
mkdir $HOME\birdnet-wsl -Force | Out-Null
cd $HOME\birdnet-wsl
$base = 'https://raw.githubusercontent.com/KiNyAN/BirdNET-Pi/main/dev/wsl'
irm "$base/Opsaet-WSL.ps1"        -OutFile Opsaet-WSL.ps1
irm "$base/Start-BirdNET-WSL.ps1" -OutFile Start-BirdNET-WSL.ps1
```

### 2. Kør opsætningen

```powershell
powershell -ExecutionPolicy Bypass -File .\Opsaet-WSL.ps1
```

Scriptet:

1. Installerer WSL og Debian, hvis de mangler. Første gang bliver du bedt om
   et **Linux-brugernavn og en adgangskode** (vælg selv; det er kun til Debian).
   Beder Windows om en genstart, så genstart og kør scriptet igen.
2. Slår **systemd** til i Debian og giver din Linux-bruger **passwordless sudo**
   (det kræver BirdNET-Pi-installeren, ligesom på Pi'en).
3. Kloner repoet til `~/BirdNET-Pi` i Debian og kører `dev/wsl/install-dev.sh`,
   som installerer BirdNET-Pi (5-15 minutter).

Vil du teste en anden branch: `.\Opsaet-WSL.ps1 -Branch min-branch`.

### 3. Start testmiljøet

```powershell
cd $HOME\birdnet-wsl
powershell -ExecutionPolicy Bypass -File .\Start-BirdNET-WSL.ps1
```

WSL lukker Debian ned kort efter, at det sidste terminalvindue er lukket, også
selvom services kører. `Start-BirdNET-WSL.ps1` holder Debian kørende i
baggrunden og åbner <http://localhost/>. Stop igen med
`powershell -ExecutionPolicy Bypass -File .\Start-BirdNET-WSL.ps1 -Stop`.

| Side | Adresse |
|---|---|
| Webinterface | <http://localhost/> |
| Dashboard | <http://localhost/dashboard/> |
| Statistik (Streamlit) | <http://localhost/stats> |
| Log | <http://localhost/log> |

### 4. Fød testlyd ind

Åbn Debian (skriv `debian` i Start-menuen eller `wsl -d Debian`) og kør:

```bash
~/BirdNET-Pi/dev/wsl/feed-audio.sh --fast
```

Uden argumenter bruges repoets testoptagelse af en husskade
(`tests/testdata/Pica pica_30s.wav`). Efter få sekunder skal der stå en
husskade (*Pica pica*) i webinterfacet. Følg analysen med
`journalctl -fu birdnet_analysis`.

Andre muligheder:

```bash
# Dine egne filer eller mapper (wav, mp3, flac, ogg, m4a ...)
~/BirdNET-Pi/dev/wsl/feed-audio.sh ~/lyd/solsort.mp3 ~/lyd/morgenkor/

# Lyd fra Windows-drevet (f.eks. Overførsler)
~/BirdNET-Pi/dev/wsl/feed-audio.sh /mnt/c/Users/<dit-windows-navn>/Downloads/fugle/

# Som en rigtig mikrofon: én bid hvert 15. sekund, i ring
~/BirdNET-Pi/dev/wsl/feed-audio.sh --loop ~/lyd/
```

Filerne deles i bidder på `RECORDING_LENGTH` sekunder (normalt 15), omkodes til
48 kHz wav og lægges i `~/BirdSongs/StreamData` med samme navneformat som Pi'ens
optagelser. Uden `--fast` får hver bid tidsstemplet "nu" og der ventes 15 s
mellem bidderne. Med `--fast` kommer alle med det samme, med tidsstempler bagud
i tid.

## Hent rigtige data fra Pi'en

Først én gang i Debian:

```bash
cd ~/BirdNET-Pi
cp dev/wsl/dev.env.example dev/wsl/dev.env
nano dev/wsl/dev.env            # sæt PI_HOST=<bruger>@<pi-navn>.local
ssh-keygen -t ed25519           # kun hvis du ikke har en nøgle i Debian
ssh-copy-id <bruger>@<pi-navn>.local
```

Derefter, når du vil opdatere:

```bash
~/BirdNET-Pi/dev/wsl/sync-from-pi.sh              # database + klip fra 7 dage
~/BirdNET-Pi/dev/wsl/sync-from-pi.sh --days 30    # flere dage
~/BirdNET-Pi/dev/wsl/sync-from-pi.sh --no-clips   # kun databasen
~/BirdNET-Pi/dev/wsl/sync-from-pi.sh --lists      # også artslister
```

Scriptet laver et konsistent øjebliksbillede af `birds.db` på Pi'en (med
`sqlite3 .backup`, så Pi'en kan køre videre imens), henter det og lydklippene
fra `BirdSongs/Extracted/By_Date`, og gemmer din gamle lokale database som
`birds.db.bak`. Pi'en ændres ikke. Hverken `birdnet.conf` eller `apprise.txt`
hentes.

Klippene fra Pi'en kan også fødes ind igen for at teste nye indstillinger:

```bash
~/BirdNET-Pi/dev/wsl/feed-audio.sh --fast ~/BirdSongs/Extracted/By_Date/2026-12-01/
```

**`.local` virker ikke i WSL?** WSL2 kører bag sin egen NAT, så mDNS-navne
(`*.local`) virker ikke altid. Brug så Pi'ens IP-adresse i `PI_HOST`. Du finder
den i routeren eller med `ping <pi-navn>.local` i Windows PowerShell.

## Udvikling i hverdagen

- Hent de nyeste ændringer fra GitHub: `cd ~/BirdNET-Pi && git pull`.
  Dashboardet og PHP-siderne virker med det samme; ændres Python-services, så
  genstart dem (se nedenfor).
- Koden ligger i `~/BirdNET-Pi` i Debian. Åbn den i VS Code med udvidelsen
  *WSL*: `cd ~/BirdNET-Pi && code .`
- Webinterfacet (PHP) læser direkte fra `~/BirdNET-Pi`, så ændringer ses ved
  genindlæsning i browseren.
- Efter ændringer i Python-services:
  `sudo systemctl restart birdnet_analysis birdnet_stats`
- Kør testene:
  ```bash
  cd ~/BirdNET-Pi && source birdnet/bin/activate
  pip install pytest && python -m pytest tests
  ```
- **Tryk ikke på "Update" i webinterfacet.** Den kører `update_birdnet.sh`,
  som laver `git reset --hard` og sletter dine ucommittede ændringer.
  Automatisk opdatering er slået fra i testmiljøet.
- Lokale indstillinger (breddegrad/længdegrad, sprog, MIN_CONFIDENCE osv.)
  sættes i webinterfacet under *Settings* og gemmes i den lokale
  `birdnet.conf`, som aldrig committes. Installeren gætter en position ud fra
  din IP-adresse; ret den gerne til den rigtige, hvis artsfilteret skal ligne
  Pi'ens.

### Dashboard (React) med hot reload

Node.js skal kun bruges på udviklingsmaskinen, ikke på Pi'en.

```bash
sudo apt install -y nodejs npm
cd ~/BirdNET-Pi/dashboard
npm install
BIRDNET_URL=http://localhost npm run dev -- --host
```

Åbn den adresse Vite skriver (normalt <http://localhost:5173/dashboard/>).
API-kald sendes videre til den lokale BirdNET-Pi. Sæt `BIRDNET_URL` til Pi'ens
adresse, hvis du vil se live-data fra Pi'en i stedet. Byg til sidst med
`npm run build` og commit `homepage/dashboard/` sammen med kildekoden.

## Manuel opsætning (uden PowerShell-scriptet)

1. PowerShell som administrator: `wsl --install -d Debian`, genstart hvis der
   bedes om det, og opret Linux-brugeren.
2. I Debian:
   ```bash
   echo "$USER ALL=(ALL) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/010_$USER-nopasswd
   sudo chmod 0440 /etc/sudoers.d/010_$USER-nopasswd
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```
3. I PowerShell: `wsl --shutdown`, og åbn Debian igen.
4. I Debian:
   ```bash
   sudo apt update && sudo apt install -y git
   git clone https://github.com/KiNyAN/BirdNET-Pi.git ~/BirdNET-Pi
   ~/BirdNET-Pi/dev/wsl/install-dev.sh
   ```
5. I PowerShell: `wsl --terminate Debian`, og start igen.

## Fejlfinding

| Problem | Løsning |
|---|---|
| `systemd kører ikke` | Tjek at `/etc/wsl.conf` indeholder `[boot]` og `systemd=true`, og kør `wsl --shutdown` i PowerShell. |
| `Passwordless sudo virker ikke` | Se trin 2 under *Manuel opsætning*. |
| <http://localhost/> svarer ikke | I Debian: `systemctl --failed` og `sudo systemctl restart caddy php*-fpm`. Bruger et andet program port 80 i Windows, så prøv WSL-IP'en fra `hostname -I`. |
| Ingen detektioner efter `feed-audio.sh` | `journalctl -u birdnet_analysis -n 50`. Kører `birdnet_recording.service` alligevel, så `sudo systemctl disable --now birdnet_recording`. |
| Debian lukker ned af sig selv | Brug `Start-BirdNET-WSL.ps1`, eller hold et Debian-vindue åbent. |
| Kør installeren forfra | `~/BirdNET-Pi/dev/wsl/install-dev.sh --force` |
| Slet hele testmiljøet | PowerShell: `wsl --unregister Debian` (sletter alt i Debian, også ucommittet kode). |
