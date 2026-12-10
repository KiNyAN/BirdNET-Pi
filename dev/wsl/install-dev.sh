#!/usr/bin/env bash
# Installerer BirdNET-Pi som lokalt test-/udviklingsmiljø i WSL2 (Debian 12/13).
#
# Brug (inde i WSL, som din almindelige bruger):
#   ~/BirdNET-Pi/dev/wsl/install-dev.sh            # første installation
#   ~/BirdNET-Pi/dev/wsl/install-dev.sh --wsl-only # kør kun WSL-tilpasningerne igen
#
# Scriptet bruger repoets egen installer (scripts/install_birdnet.sh), præcis som
# på Pi'en, men uden newinstaller.sh (som kloner upstream og genstarter maskinen).
# Bagefter slås mikrofonoptagelse og livestream fra, fordi WSL ikke har lydkort.
# Lyd fødes i stedet ind med dev/wsl/feed-audio.sh.
set -euo pipefail
# shellcheck source=dev/wsl/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

WSL_ONLY=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --wsl-only) WSL_ONLY=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) die "Ukendt argument: $arg" ;;
  esac
done

require_not_root

REPO_DIR="$HOME/BirdNET-Pi"

check_prereqs() {
  info "Tjekker forudsætninger"
  is_wsl || warn "Det ligner ikke WSL. Scriptet er lavet til WSL2, men fortsætter."
  [ "$(uname -m)" = "x86_64" ] || die "Forventer x86_64, fandt $(uname -m)."

  # shellcheck source=/dev/null
  . /etc/os-release
  case "${ID:-}-${VERSION_ID:-}" in
    debian-12|debian-13) ;;
    *) warn "BirdNET-Pi understøtter Debian 12 og 13 på x86_64. Du kører ${PRETTY_NAME:-ukendt}." ;;
  esac

  [ "$(cat /proc/1/comm)" = "systemd" ] || die "systemd kører ikke. Kør dev\\wsl\\Opsaet-WSL.ps1 i Windows (eller sæt [boot] systemd=true i /etc/wsl.conf) og genstart med 'wsl --shutdown'."

  sudo -K
  sudo -n true 2>/dev/null || die "Passwordless sudo virker ikke. Opsaet-WSL.ps1 sætter det op, ellers se vejledningen."

  # Installeren kræver at repoet ligger præcis i ~/BirdNET-Pi
  local here
  here="$(cd "$DEV_WSL_DIR/../.." && pwd)"
  [ "$here" = "$REPO_DIR" ] || die "Repoet skal ligge i $REPO_DIR (ligger i $here). Installeren bruger den sti fast."
  case "$here" in
    /mnt/*) die "Læg ikke repoet på Windows-drevet (/mnt/c ...). Det skal ligge i Linux-filsystemet." ;;
  esac
}

install_packages() {
  info "Installerer pakker som installeren selv forudsætter (git, jq, curl, gnupg, python3-venv)"
  sudo apt-get update -qq
  sudo apt-get install -y -qq git jq curl gnupg ca-certificates python3 python3-venv sqlite3 >/dev/null
}

run_installer() {
  if [ -f /etc/birdnet/birdnet.conf ] && [ "$FORCE" -ne 1 ]; then
    info "BirdNET-Pi ser allerede ud til at være installeret (/etc/birdnet/birdnet.conf findes). Springer installeren over (brug --force for at køre den igen)."
    return
  fi
  info "Kører scripts/install_birdnet.sh (tager typisk 5-15 minutter)"
  mkdir -p "$HOME/birdnet-install-logs"
  (cd "$HOME/birdnet-install-logs" && "$REPO_DIR/scripts/install_birdnet.sh")
}

wsl_tweaks() {
  info "Tilpasser installationen til WSL"
  # Ingen mikrofon/lydkort i WSL: optagelse og livestream ville bare fejle i loop.
  # avahi (mDNS-alias) giver ikke mening bag WSL's NAT.
  local svc
  for svc in birdnet_recording.service custom_recording.service livestream.service "avahi-alias@$(hostname).local.service"; do
    if systemctl list-unit-files "$svc" >/dev/null 2>&1; then
      sudo systemctl disable --now "$svc" >/dev/null 2>&1 || true
    fi
  done

  # Sørg for at den automatiske opdatering er slået fra. update_birdnet.sh laver
  # 'git reset --hard' og ville slette dine ucommittede ændringer.
  if grep -q '^AUTOMATIC_UPDATE=' /etc/birdnet/birdnet.conf; then
    sudo sed -i 's/^AUTOMATIC_UPDATE=.*/AUTOMATIC_UPDATE=0/' /etc/birdnet/birdnet.conf
  fi

  local recs
  recs=$(birdnet_conf_value RECS_DIR "$HOME/BirdSongs")
  mkdir -p "$recs/StreamData"

  sudo systemctl daemon-reload
}

summary() {
  local ip
  ip=$(hostname -I 2>/dev/null | awk '{print $1}')
  cat <<EOF

$(info "Færdig")
Genstart WSL én gang, så alle services starter rent (svarer til Pi'ens reboot):
  Kør i Windows PowerShell:  wsl --terminate ${WSL_DISTRO_NAME:-Debian}
  Åbn derefter Debian igen.

Webinterface:   http://localhost/   (eller http://${ip:-<wsl-ip>}/)
Statistik:      http://localhost/stats
Log:            http://localhost/log

Næste skridt:
  1. Fød testlyd ind:       ~/BirdNET-Pi/dev/wsl/feed-audio.sh
  2. Hent data fra Pi'en:   ~/BirdNET-Pi/dev/wsl/sync-from-pi.sh
     (kopier først dev/wsl/dev.env.example til dev/wsl/dev.env og sæt PI_HOST)

Husk: Tryk IKKE på "Update" i webinterfacet. Den laver 'git reset --hard' og sletter
dine ucommittede ændringer i ~/BirdNET-Pi.
EOF
}

check_prereqs
if [ "$WSL_ONLY" -ne 1 ]; then
  install_packages
  run_installer
fi
wsl_tweaks
summary
