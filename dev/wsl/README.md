# dev/wsl – lokalt testmiljø i WSL2

Hjælpescripts til at køre BirdNET-Pi på en Windows-PC (WSL2 + Debian) som
test- og udviklingsmiljø. Den fulde vejledning står i
[docs/lokalt-testmiljo-wsl.md](../../docs/lokalt-testmiljo-wsl.md).

| Fil | Kører i | Formål |
|---|---|---|
| `Opsaet-WSL.ps1` | Windows PowerShell | Installerer WSL/Debian, slår systemd og passwordless sudo til, kloner repoet og installerer BirdNET-Pi |
| `Start-BirdNET-WSL.ps1` | Windows PowerShell | Holder Debian kørende i baggrunden og åbner webinterfacet (`-Stop` stopper) |
| `install-dev.sh` | Debian | Kører repoets egen installer og slår optagelse/livestream fra |
| `feed-audio.sh` | Debian | Fødder lydfiler ind i stedet for en mikrofon |
| `sync-from-pi.sh` | Debian | Henter `birds.db` og lydklip fra den rigtige Pi (aldrig `birdnet.conf`/`apprise.txt`) |
| `dev.env.example` | – | Skabelon til `dev.env` (lokale indstillinger, i `.gitignore`) |

Ingen personlige oplysninger (API-nøgler, passwords, Wi-Fi, koordinater) i
repoet. Brug pladsholdere.
