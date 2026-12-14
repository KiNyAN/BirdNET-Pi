# Tekniske specifikationer for referenceinstallationen

Denne fork (KiNyAN/BirdNET-Pi) bygger på [Nachtzuster/BirdNET-Pi](https://github.com/Nachtzuster/BirdNET-Pi)
og er udviklet og testet mod én konkret installation, "fugle-pi". Dokumentet
beskriver hvad softwaren er bygget til at køre på, så ændringer kan vurderes mod
den platform.

> Personlige oplysninger (adresse, koordinater, Wi-Fi-navne og -koder,
> API-nøgler, passwords) står aldrig her. De findes kun i konfigurationen på selve
> Pi'en (`/etc/birdnet/birdnet.conf` og NetworkManager).

Værdierne er aflæst på Pi'en 2026-12-14. Se [Sådan hentes detaljerne](#sådan-hentes-detaljerne) for at opdatere dem.

## Overblik

| Område | Valg |
|---|---|
| Computer | Raspberry Pi 5 Model B Rev 1.1, 1 GB RAM, aktiv køler |
| Styresystem | Raspberry Pi OS Lite 64-bit (Debian 13 "trixie", aarch64) |
| Optagelse | BOYA BY-M1 lavaliermikrofon via USB-lydkort, mono |
| Analyse | BirdNET GLOBAL 6K V2.4 (TFLite) lokalt på Pi'en |
| Web | Caddy med HTTPS (`tls internal`) på `https://fugle-pi.local` |
| Netværk | Trådløst via USB Wi-Fi-adapter (ingen kabel mulig) |
| Placering | Pi'en på et loft med fast strøm, mikrofonen udendørs under gavlen |

## Hardware

### Computer

| Komponent | Specifikation |
|---|---|
| Model | Raspberry Pi 5 Model B Rev 1.1, 1 GB RAM (990 MiB synligt) |
| Køling | Officiel Raspberry Pi 5 Active Cooler |
| Lager | microSD, 64 GB (59,5 GiB) |
| Swap | zram, 990 MiB (komprimeret i RAM) |
| Strømforsyning | Officiel Raspberry Pi 15 W USB-C (5 V / 3 A, EU), fast netstrøm. Med 15 W begrænser Pi 5 USB-portene til 600 mA i alt, hvilket rækker til lydkort og Wi-Fi-adapter. |
| Ur (RTC) | Intet RTC-batteri. Tiden kommer fra NTP, så tidsstempler kan være forkerte efter et strømsvigt uden netværk. |
| Hostname / bruger | `fugle-pi` / `kinyan` (passwordless sudo, som installeren kræver) |

### Lyd

| Komponent | Specifikation |
|---|---|
| Mikrofon | BOYA BY-M1 (ikke BY-M1S), rundtopfangende elektret-kondensator, 3,5 mm TRRS |
| Mikrofonindstilling | Kontakten står på "Camera" (LR44-batteriet driver mikrofonens forforstærker) |
| Lydkort | Generisk USB-til-3,5 mm-lydkort, "AB13X USB Audio" (USB-id `0020:0b21`), ALSA card 0 |
| Kanaler | Mono. `CHANNELS=1` anbefales i `birdnet.conf` (standard er 2). |
| Optagelse | `arecord`, 48 kHz, filer på `RECORDING_LENGTH=15` sekunder |

### Mikrofonhus (udendørs)

- Lodret PVC-rør (Ø40–50 mm, 12–15 cm) eller en 90°-bøjning med åben bund.
- Kabel ind gennem en PG7/M12-kabelforskruning i toppen med drypløkke.
- Mikrofonen med skum/"deadcat" hænger nedad 2–3 cm inde i røret.
- Insektnet over bunden.
- BOYA'ens batteriboks bliver tørt på loftet, kun mikrofonen sidder ude.

### Netværk

| Komponent | Specifikation |
|---|---|
| Wi-Fi | USB-adapter "Dual Band USB" med Realtek RTL8821CU (USB-id `0bda:c820`, Wi-Fi 5 + Bluetooth, lille antenne) |
| Strømsparing | Wi-Fi powersave slået fra (`802-11-wireless.powersave 2` via `nmcli`) |
| Indbygget Wi-Fi | Kan slås fra med `dtoverlay=disable-wifi` i `/boot/firmware/config.txt`, hvis adapteren bruges alene |
| Kabelnet | Ikke muligt på placeringen |

## Software

| Lag | Specifikation |
|---|---|
| OS | Raspberry Pi OS Lite 64-bit, Debian 13 "trixie" |
| Kerne | Linux 6.18.65+rpt-rpi-2712 (aarch64) |
| BirdNET-Pi | Denne fork, baseret på Nachtzuster (installeret med `newinstaller.sh`) |
| Python | 3.13.5, virtuelt miljø i `~/BirdNET-Pi/birdnet`, pakker fra `requirements.txt` |
| Model | `BirdNET_GLOBAL_6K_V2.4_Model_FP16` (TFLite), artsfilter via "range model" |
| Database | SQLite (`~/BirdNET-Pi/scripts/birds.db`) |
| Webserver | Caddy v2.11.9 + PHP-FPM |
| Logning | Persistent journal (`/var/log/journal`), så logs overlever genstart |
| Midlertidige filer | `StreamData` ligger på tmpfs (RAM) |

### Webadgang og porte

| Adresse | Indhold |
|---|---|
| `https://fugle-pi.local/` | BirdNET-Pi's webflade |
| `https://fugle-pi.local/dashboard/` | Forkens React-dashboard |
| `:8501` | Statistik (Streamlit) |
| `:8080` | Logs |
| `:8000` | Lydstream |
| `:8888` | Webterminal (GoTTY), må aldrig eksponeres udadtil |

Fjernadgang sker med SSH (`ssh kinyan@fugle-pi.local`) og Raspberry Pi Connect.
Adgang udefra er planlagt via Tailscale, uden portåbning i routeren.

### Dashboard

- Statisk React-build (Vite + TypeScript) i `homepage/dashboard/`, serveret af Caddy
  som `index.php`. Pi'en har ikke brug for Node.js, og der kører ingen ekstra tjeneste.
- Byggede filer committes. Genbyg med `npm run build` i `dashboard/` på en udviklermaskine.
- Responsivt: TV/skærm, iPad (liggende og stående) og iPhone.
- Data kommer fra `scripts/api.php` (`/api/v1/...`).

### Forkens tilføjelser i forhold til Nachtzuster

| PR | Ændring |
|---|---|
| #1 | Robusthed når Pi'en er offline (rapportering blokerer ikke analysen m.m.) |
| #2, #3 | Dashboard på `/dashboard/` |
| #4, #6, #7 | Optagelser pr. art, sletning af fejlbestemte optagelser, oversigt over alle arter |
| #5 | Lokalt testmiljø på Windows/WSL2 ([lokalt-testmiljo-wsl.md](lokalt-testmiljo-wsl.md)) |
| #8 | BirdWeather: kun sikre fund (`BIRDWEATHER_THRESHOLD`, standard 0,85) og aldrig optagelser med menneskelyde |

### Anbefalede indstillinger

| Indstilling | Værdi | Begrundelse |
|---|---|---|
| `MIN_CONFIDENCE` | 0,50–0,60 (0,30–0,40 ved test) | Standard 0,70 er stram for en mikrofon i et rør |
| `CHANNELS` | 1 | Mikrofonen er mono |
| `PRIVACY_THRESHOLD` | 1 | Filtrerer menneskelyde fra |
| `BIRDWEATHER_THRESHOLD` | 0,85 | Kun sikre fund deles |
| Adresse i *Settings > Advanced* | `https://fugle-pi.local` | Frem for at rette Caddyfile i hånden, som overskrives ved opdatering |

## Ydeevne (målt)

- Strøm og temperatur: `vcgencmd get_throttled` gav `0x0` (ingen underspænding eller throttling).
- Hukommelse er den stramme ressource: 1 GB RAM, ca. 750 MiB i brug og 240 MiB til rådighed i drift (2026-12-14). Nye funktioner bør ikke tilføje tjenester, der kører hele tiden.
- Analyse: ca. 0,43 s pr. 15-sekunders optagelse på Pi 5.
- Test med afspillet musvit: fundet med 0,73 i sikkerhed.
- Udklip gemmes i `~/BirdSongs/Extracted`.

## Udviklingsmiljø

- Windows 11 med WSL2 (Debian, x86_64), se [lokalt-testmiljo-wsl.md](lokalt-testmiljo-wsl.md).
- Forken understøtter aarch64 (Pi) og x86_64 (Debian 12/13, kun til udvikling).

## Sådan hentes detaljerne

Kør dette på Pi'en for at opdatere værdierne. Outputtet
indeholder ingen hemmeligheder, men tjek det alligevel før det sættes ind her.

```sh
cat /proc/device-tree/model; echo
free -h | head -2
lsblk -d -o NAME,SIZE,MODEL,TRAN
grep -E 'PRETTY_NAME|VERSION_CODENAME' /etc/os-release
uname -srm
python3 --version
caddy version
arecord -l
lsusb
vcgencmd get_throttled
```
