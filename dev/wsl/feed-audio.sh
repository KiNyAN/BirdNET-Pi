#!/usr/bin/env bash
# Fødder lydfiler ind i BirdNET-Pi i stedet for en mikrofon.
#
# Brug:
#   feed-audio.sh [--fast] [--loop] [FIL|MAPPE ...]
#
# Uden argumenter bruges repoets testlyd (tests/testdata/*.wav, en husskade).
# Filer kan være wav, mp3, flac, ogg, m4a ... (alt hvad ffmpeg kan læse).
# Mapper gennemsøges rekursivt. Klip fra Pi'ens BirdSongs/Extracted/By_Date
# (mp3) virker fint, f.eks. efter sync-from-pi.sh.
#
# Hver fil omkodes til 48 kHz/16-bit wav, deles i bidder af RECORDING_LENGTH
# sekunder (normalt 15) og kopieres ind i $RECS_DIR/StreamData med samme
# filnavn som arecord bruger på Pi'en (ÅÅÅÅ-MM-DD-birdnet-TT:MM:SS.wav).
# birdnet_analysis.service opdager filerne via inotify og analyserer dem.
#
#   (standard)  Én bid pr. RECORDING_LENGTH sekunder, med tidsstempel = nu.
#               Opfører sig som en rigtig mikrofon.
#   --fast      Alle bidder med det samme. Tidsstemplerne lægges bagud i tid
#               (slutter ved "nu"), så rækkefølgen stadig er korrekt.
#   --loop      Start forfra når alle filer er brugt (stop med Ctrl+C).
#               Kun i realtid (ikke sammen med --fast).
set -euo pipefail
# shellcheck source=dev/wsl/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

FAST=0
LOOP=0
INPUTS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --fast) FAST=1 ;;
    --loop) LOOP=1 ;;
    -h|--help) sed -n '2,23p' "$0"; exit 0 ;;
    -*) die "Ukendt argument: $1" ;;
    *) INPUTS+=("$1") ;;
  esac
  shift
done

[ "$FAST" -eq 1 ] && [ "$LOOP" -eq 1 ] && die "--fast og --loop kan ikke bruges sammen."
require_not_root
command -v ffmpeg >/dev/null || die "ffmpeg mangler (installeres normalt af BirdNET-Pi-installeren)."
command -v ffprobe >/dev/null || die "ffprobe mangler (følger med ffmpeg)."

RECS_DIR=$(birdnet_conf_value RECS_DIR "$HOME/BirdSongs")
LENGTH=$(birdnet_conf_value RECORDING_LENGTH 15)
CHANNELS=$(birdnet_conf_value CHANNELS 2)
STREAM_DIR="$RECS_DIR/StreamData"
[ -d "$STREAM_DIR" ] || die "$STREAM_DIR findes ikke. Er BirdNET-Pi installeret (install-dev.sh)?"

if systemctl is-active --quiet birdnet_recording.service 2>/dev/null; then
  warn "birdnet_recording.service kører også. Slå den fra: sudo systemctl disable --now birdnet_recording.service"
fi
if ! systemctl is-active --quiet birdnet_analysis.service 2>/dev/null; then
  warn "birdnet_analysis.service kører ikke, så filerne bliver først analyseret når den starter."
fi

if [ ${#INPUTS[@]} -eq 0 ]; then
  INPUTS=("$DEV_WSL_DIR/../../tests/testdata")
fi

# Saml alle lydfiler
FILES=()
for input in "${INPUTS[@]}"; do
  if [ -d "$input" ]; then
    while IFS= read -r -d '' f; do FILES+=("$f"); done < <(
      find "$input" -type f \( -iname '*.wav' -o -iname '*.mp3' -o -iname '*.flac' \
        -o -iname '*.ogg' -o -iname '*.m4a' -o -iname '*.opus' \) -print0 | sort -z)
  elif [ -f "$input" ]; then
    FILES+=("$input")
  else
    die "Findes ikke: $input"
  fi
done
[ ${#FILES[@]} -gt 0 ] || die "Ingen lydfiler fundet."

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Del alle filer i bidder på forhånd
info "Forbereder ${#FILES[@]} fil(er) i bidder på ${LENGTH} s"
n=0
for f in "${FILES[@]}"; do
  n=$((n + 1))
  ffmpeg -hide_banner -loglevel error -nostdin -i "$f" -vn -acodec pcm_s16le \
    -ac "$CHANNELS" -ar 48000 -f segment -segment_time "$LENGTH" \
    "$WORK/$(printf '%05d' "$n")-%04d.wav"
done

# Bidder under 3 s giver ikke meningsfulde detektioner, så de springes over
CHUNKS=()
for c in "$WORK"/*.wav; do
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$c")
  if awk -v d="$dur" 'BEGIN { exit !(d >= 3) }'; then
    CHUNKS+=("$c")
  fi
done
[ ${#CHUNKS[@]} -gt 0 ] || die "Lyden var for kort (under 3 s)."
info "${#CHUNKS[@]} bid(der) klar"

feed_once() {
  local start i ts name
  if [ "$FAST" -eq 1 ]; then
    start=$(( $(date +%s) - ${#CHUNKS[@]} * LENGTH ))
  fi
  for i in "${!CHUNKS[@]}"; do
    if [ "$FAST" -eq 1 ]; then
      ts=$((start + i * LENGTH))
    else
      ts=$(date +%s)
    fi
    name="$(date -d "@$ts" +%F)-birdnet-$(date -d "@$ts" +%H:%M:%S).wav"
    # cp (ikke mv): analysen lytter efter IN_CLOSE_WRITE, som mv ikke udløser
    cp "${CHUNKS[$i]}" "$STREAM_DIR/$name"
    echo "  -> $name"
    if [ "$FAST" -eq 1 ]; then
      sleep 0.5
    elif [ "$i" -lt $(( ${#CHUNKS[@]} - 1 )) ] || [ "$LOOP" -eq 1 ]; then
      sleep "$LENGTH"
    fi
  done
}

info "Fødder lyd ind i $STREAM_DIR"
feed_once
while [ "$LOOP" -eq 1 ]; do
  feed_once
done
info "Færdig. Se resultatet på http://localhost/ eller følg loggen med: journalctl -fu birdnet_analysis"
