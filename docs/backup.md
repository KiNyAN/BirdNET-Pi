# Automatisk backup til pc'en

Pi'en laver en backup hver nat, og en Windows-pc henter den af sig selv, når den
er tændt. Pc'en behøver ikke være tændt på et bestemt tidspunkt.

## Hvad der kommer med

| Hvad | Hvor længe gemmes det |
|---|---|
| Databasen med alle fund, indstillinger og artslister | På Pi'en: 7 seneste nætter. På pc'en: 7 seneste og én for hver af de seneste 12 måneder |
| Den bedste optagelse af hver art med spektrogram | På pc'en, også når en ny rekord afløser den |

Øvrige optagelser kommer ikke med. For hver måned gemmer pc'en den største
databasekopi, så en tom database efter et nyt SD-kort ikke fortrænger den gode.

**Backuppen indeholder adgangskoder, API-nøgler og stationens koordinater.** Læg
den ikke i en delt mappe, og læg den aldrig i Git.

## Sådan virker det

- En systemd-timer kører `scripts/pi_backup.py create` kl. 03:30. Var Pi'en
  slukket, sker det ved næste start. Optagelsen fortsætter imens, og intet
  bliver liggende i hukommelsen.
- En planlagt opgave i Windows henter det, der mangler, kort efter logon og hver
  3. time. Hver fil kontrolleres med SHA-256.
- Pc'en får sin egen SSH-nøgle. Den kan **kun** hente backup, ikke logge ind,
  ændre eller slette noget på Pi'en.
- `/api/v1/backup` fortæller dashboardet, hvornår der sidst blev lavet og hentet
  en backup, og advarer efter henholdsvis 3 og 14 dage.

## Opsætning

1. Opdatér BirdNET-Pi på Pi'en (*Tools > System Controls > Update*).
2. Åbn PowerShell på pc'en (ikke som administrator), og kør:

   ```powershell
   $url = 'https://raw.githubusercontent.com/KiNyAN/BirdNET-Pi/main/backup/windows/FuglePi-Backup.ps1'
   Invoke-WebRequest -UseBasicParsing $url -OutFile "$env:TEMP\FuglePi-Backup.ps1"
   powershell -ExecutionPolicy Bypass -File "$env:TEMP\FuglePi-Backup.ps1" -Opsaet
   ```

3. Skriv Pi'ens SSH-adresse (`bruger@navn`) og dens adgangskode, når der bliver
   spurgt. Scriptet henter den første backup og prøver den planlagte opgave.

Backuppen ligger i `FuglePi-backup` i din brugermappe. Tilføj f.eks.
`-Mappe D:\FuglePi-backup` for at vælge et andet sted. Opsætningen kan køres igen,
hvis Pi'en får en ny adresse.

## Hent nu, og se hvordan det går

```powershell
cd ~\FuglePi-backup
powershell -ExecutionPolicy Bypass -File .\FuglePi-Backup.ps1
Get-Content .\log.txt -Encoding UTF8 -Tail 10
```

På Pi'en: `journalctl -u birdnet-backup` og `systemctl list-timers birdnet-backup.timer`.

## Gendannelse, f.eks. efter et nyt SD-kort

1. Installér BirdNET-Pi på det nye SD-kort.
2. Fjern den gamle Pi's fingeraftryk på pc'en: `ssh-keygen -R <Pi'ens navn>`.
3. Kør på pc'en:

   ```powershell
   cd ~\FuglePi-backup
   powershell -ExecutionPolicy Bypass -File .\FuglePi-Backup.ps1 -Gendan
   ```

4. Vælg en backup på listen, og skriv `JA`. Den mest komplette er foreslået.
5. Kør scriptet med `-Opsaet`, så det nye SD-kort også får natlig backup.

Databasen på Pi'en **erstattes**. Den hidtidige gemmes som
`~/BirdNET-Pi/scripts/birds.db.before-restore`. Med `-UdenIndstillinger` beholder
Pi'en sine nuværende indstillinger og artslister.

## Slå det fra

- Pc'en: `powershell -ExecutionPolicy Bypass -File .\FuglePi-Backup.ps1 -Fjern`
- Pi'en: `~/BirdNET-Pi/scripts/install_pi_backup.sh --remove`

De backupper, der allerede er lavet, bliver liggende begge steder.
