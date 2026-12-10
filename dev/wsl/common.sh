# Fælles hjælpefunktioner til dev/wsl-scripts. Sources, køres ikke direkte.
# shellcheck shell=bash

DEV_WSL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Standardværdier (kan overskrives i dev/wsl/dev.env eller som miljøvariabler)
: "${SYNC_DAYS:=7}"

if [ -f "$DEV_WSL_DIR/dev.env" ]; then
  # shellcheck source=/dev/null
  source "$DEV_WSL_DIR/dev.env"
fi

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mAdvarsel:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mFejl:\033[0m %s\n' "$*" >&2; exit 1; }

is_wsl() { grep -qi microsoft /proc/version 2>/dev/null; }

require_not_root() {
  [ "$EUID" -ne 0 ] || die "Kør scriptet som din almindelige bruger, ikke som root."
}

birdnet_conf_value() {
  # Læser én værdi fra /etc/birdnet/birdnet.conf uden at source hele filen.
  local key=$1 default=${2:-}
  local val=
  if [ -r /etc/birdnet/birdnet.conf ]; then
    val=$(sed -n "s/^${key}=//p" /etc/birdnet/birdnet.conf | tail -n 1 | tr -d '"')
  fi
  # Udvid $HOME i stier som RECS_DIR=$HOME/BirdSongs
  val=${val//\$HOME/$HOME}
  echo "${val:-$default}"
}
