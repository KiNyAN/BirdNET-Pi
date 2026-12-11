#!/usr/bin/env bash
# Henter realistiske data fra den rigtige BirdNET-Pi til det lokale testmiljø.
#
# Brug:
#   sync-from-pi.sh [--host bruger@pi] [--days N] [--no-clips] [--lists]
#
#   --host      SSH-mål (standard: PI_HOST fra dev/wsl/dev.env)
#   --days N    Hent lydklip fra de seneste N dage (standard: SYNC_DAYS, ellers 7)
#   --no-clips  Hent kun databasen
#   --lists     Hent også artslisterne (include/exclude/whitelist/confirmed)
#
# Hvad der hentes:
#   - birds.db (et konsistent øjebliksbillede lavet med sqlite3 .backup på Pi'en)
#     -> ~/BirdNET-Pi/scripts/birds.db  (er i .gitignore)
#   - lydklip og spektrogrammer fra BirdSongs/Extracted/By_Date
#     -> ~/BirdSongs/Extracted/By_Date  (ligger uden for repoet)
#
# Hvad der ALDRIG hentes: birdnet.conf, apprise.txt og andre filer med
# API-nøgler, passwords eller koordinater. Det lokale miljø beholder sin egen
# birdnet.conf, så det ikke uploader til BirdWeather eller sender notifikationer.
#
# Bemærk: birds.db indeholder breddegrad/længdegrad for hver detektion. Den er
# i .gitignore (scripts/*.db) og må aldrig committes.
#
# Pi'en skal kunne nås med SSH-nøgle (ssh-copy-id bruger@pi) fra WSL.
# Pi'en læses kun; intet ændres på den ud over en midlertidig fil i /tmp.
set -euo pipefail
# shellcheck source=dev/wsl/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

HOST="${PI_HOST:-}"
DAYS="$SYNC_DAYS"
CLIPS=1
LISTS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST=$2; shift ;;
    --days) DAYS=$2; shift ;;
    --no-clips) CLIPS=0 ;;
    --lists) LISTS=1 ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) die "Ukendt argument: $1" ;;
  esac
  shift
done

require_not_root
[ -n "$HOST" ] || die "Angiv Pi'en med --host bruger@pi eller PI_HOST i dev/wsl/dev.env."
[[ "$DAYS" =~ ^[0-9]+$ ]] || die "--days skal være et tal."
[ -f /etc/birdnet/birdnet.conf ] || die "BirdNET-Pi er ikke installeret lokalt endnu (kør install-dev.sh)."

LOCAL_REPO="$HOME/BirdNET-Pi"
LOCAL_DB="$LOCAL_REPO/scripts/birds.db"
LOCAL_EXTRACTED=$(birdnet_conf_value EXTRACTED "$HOME/BirdSongs/Extracted")
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=10 "$HOST")

info "Tester SSH-forbindelse til $HOST"
"${SSH[@]}" true || die "Kan ikke logge ind på $HOST med SSH-nøgle. Kør 'ssh-copy-id $HOST' først. Virker .local-navnet ikke i WSL, så brug Pi'ens IP-adresse."

# Stier på Pi'en læses fra dens birdnet.conf, men kun de to stier vi skal bruge.
# shellcheck disable=SC2016  # $HOME skal udvides på Pi'en
REMOTE_EXTRACTED=$("${SSH[@]}" 'sed -n "s/^EXTRACTED=//p" /etc/birdnet/birdnet.conf | tail -n1 | sed "s|\$HOME|$HOME|"')
REMOTE_EXTRACTED=${REMOTE_EXTRACTED:-'~/BirdSongs/Extracted'}

# --- Database ---------------------------------------------------------------
info "Laver øjebliksbillede af birds.db på Pi'en"
REMOTE_TMP="/tmp/birds-devsync-$$.db"
"${SSH[@]}" "sqlite3 ~/BirdNET-Pi/scripts/birds.db \".backup '$REMOTE_TMP'\""

TMP_DB=$(mktemp)
trap 'rm -f "$TMP_DB"; "${SSH[@]}" "rm -f $REMOTE_TMP" >/dev/null 2>&1 || true' EXIT
info "Henter birds.db"
"${SSH[@]}" "cat '$REMOTE_TMP'" > "$TMP_DB"
[ "$(sqlite3 "$TMP_DB" 'PRAGMA integrity_check;')" = "ok" ] || die "Den hentede database er ikke i orden."
COUNT=$(sqlite3 "$TMP_DB" 'SELECT COUNT(*) FROM detections;')

info "Erstatter lokal birds.db ($COUNT detektioner); den gamle gemmes som birds.db.bak"
sudo systemctl stop birdnet_analysis.service || true
[ -f "$LOCAL_DB" ] && cp -f "$LOCAL_DB" "$LOCAL_DB.bak"
cp -f "$TMP_DB" "$LOCAL_DB"
chmod g+rw "$LOCAL_DB"
sudo systemctl start birdnet_analysis.service || true

# --- Lydklip ----------------------------------------------------------------
if [ "$CLIPS" -eq 1 ] && [ "$DAYS" -gt 0 ]; then
  DATES=()
  for ((d = 0; d < DAYS; d++)); do
    DATES+=("$(date -d "-$d day" +%F)")
  done
  info "Henter lydklip for ${DAYS} dag(e): ${DATES[-1]} til ${DATES[0]}"
  mkdir -p "$LOCAL_EXTRACTED/By_Date"
  # Kun de dage der faktisk findes på Pi'en
  mapfile -t FOUND < <("${SSH[@]}" "cd $REMOTE_EXTRACTED/By_Date 2>/dev/null && ls -d ${DATES[*]} 2>/dev/null" || true)
  if [ ${#FOUND[@]} -eq 0 ]; then
    warn "Ingen lydklip fundet på Pi'en for de valgte dage."
  else
    # tar over ssh: kræver ikke rsync på Pi'en
    "${SSH[@]}" "cd $REMOTE_EXTRACTED/By_Date && tar cf - ${FOUND[*]}" \
      | tar xf - -C "$LOCAL_EXTRACTED/By_Date"
    chmod -R g+rw "$LOCAL_EXTRACTED/By_Date"
    du -sh "$LOCAL_EXTRACTED/By_Date" | awk '{print "  By_Date fylder nu " $1}'
  fi
fi

# --- Artslister (ingen hemmeligheder) ---------------------------------------
if [ "$LISTS" -eq 1 ]; then
  info "Henter artslister"
  for f in include_species_list.txt exclude_species_list.txt whitelist_species_list.txt confirmed_species_list.txt; do
    if "${SSH[@]}" "test -f ~/BirdNET-Pi/$f"; then
      "${SSH[@]}" "cat ~/BirdNET-Pi/$f" > "$LOCAL_REPO/$f"
      echo "  $f"
    fi
  done
fi

info "Færdig. Åbn http://localhost/ for at se Pi'ens data lokalt."
