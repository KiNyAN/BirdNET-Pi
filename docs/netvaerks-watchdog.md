# Netværks-watchdog

Et valgfrit script, der får Pi'en tilbage på nettet af sig selv, når routeren
eller Wi-Fi-extenderen har været nede, så man ikke skal op på loftet og
genstarte den.

## Hvad den gør

En systemd-timer kører `scripts/network_watchdog.sh` hvert andet minut (første
gang 5 minutter efter opstart). Hver kørsel er et hurtigt tjek, der ikke bliver
liggende i hukommelsen.

Nettet regnes som oppe, hvis enten **standard-gatewayen** (routeren/extenderen)
eller en af adresserne `1.1.1.1`, `8.8.8.8`, `9.9.9.9` svarer på ping. Er Pi'en
stadig forbundet til extenderen, men routeren i huset er nede, gør watchdog'en
derfor ingenting, for en genstart af Pi'en hjælper ikke i det tilfælde.

Når nettet har været væk, trapper den op, ét trin pr. udfald:

| Nede i | Handling |
|---|---|
| 5 min | Wi-Fi-enheder afbrydes og forbindes igen (`nmcli`) |
| 10 min | NetworkManager genstartes |
| 20 min | Pi'en genstartes (pænt, via `systemctl reboot`) |

For at undgå en genstarts-løkke, mens routeren er nede i lang tid, fordobles den
oppetid, Pi'en skal have før næste genstart, for hver genstart i træk: 30 min,
1 t, 2 t, 4 t ... højst én gang i døgnet. Tælleren nulstilles, så snart nettet
er tilbage. Optagelse og analyse kører videre offline indtil en genstart, og
en genstart koster kun omkring et minuts optagelse.

## Installation

```bash
cd ~/BirdNET-Pi && git pull
~/BirdNET-Pi/scripts/install_network_watchdog.sh
```

Fjern den igen med `~/BirdNET-Pi/scripts/install_network_watchdog.sh --remove`.

## Følg med

```bash
journalctl -u network-watchdog -f        # live
journalctl -u network-watchdog -b -1     # fra før sidste genstart
cat /var/lib/network-watchdog/reboots.log
systemctl list-timers network-watchdog.timer
```

## Indstillinger

Tiderne kan ændres i `/etc/default/network-watchdog` (oprettes ved
installation med standardværdierne udkommenteret). Sæt `DRY_RUN=1` for kun at
logge, hvad den ville gøre, eller `ENABLE_REBOOT=0` for at slå genstart fra og
kun bruge Wi-Fi-genforbindelse.

## Begrænsning

Hvis extenderen selv hænger og ikke vil lukke Pi'en ind, hjælper en genstart af
Pi'en ikke. Watchdog'en bliver ved med at forsøge med stigende mellemrum, så
Pi'en kommer på igen af sig selv, når extenderen er genstartet.
