#!/usr/bin/env bash
# Network watchdog: bring the station back online on its own after a
# router/extender outage, so nobody has to climb into the attic to pull the plug.
#
# Run as root every couple of minutes by network-watchdog.timer
# (see scripts/install_network_watchdog.sh). Each run is a single quick check;
# nothing stays resident in memory.
#
# The network counts as "up" when ANY of these answer a ping:
#   - the default gateway (router or Wi-Fi extender), or
#   - one of PING_TARGETS on the internet.
# So when the house router is down but the Pi is still on the extender, the Pi
# is fine and is left alone: rebooting it would not help.
#
# When the network has been down for a while, the watchdog escalates:
#   1. after RECONNECT_AFTER_MIN: disconnect and reconnect the Wi-Fi device(s)
#   2. after RESTART_NM_AFTER_MIN: restart NetworkManager
#   3. after REBOOT_AFTER_MIN: reboot the Pi
# Each step runs once per outage. To avoid a reboot loop while the router is
# down for hours, each watchdog reboot in a row doubles the uptime the Pi must
# reach before the next one (MIN_UPTIME_MIN, 2x, 4x ... capped at
# MAX_REBOOT_INTERVAL_MIN). The counter resets as soon as the network is back.
#
# Settings can be overridden in /etc/default/network-watchdog.

set -u

CONFIG_FILE=${CONFIG_FILE:-/etc/default/network-watchdog}
# shellcheck source=/dev/null
[ -r "$CONFIG_FILE" ] && . "$CONFIG_FILE"

PING_TARGETS=${PING_TARGETS:-"1.1.1.1 8.8.8.8 9.9.9.9"}
RECONNECT_AFTER_MIN=${RECONNECT_AFTER_MIN:-5}
RESTART_NM_AFTER_MIN=${RESTART_NM_AFTER_MIN:-10}
REBOOT_AFTER_MIN=${REBOOT_AFTER_MIN:-20}
MIN_UPTIME_MIN=${MIN_UPTIME_MIN:-30}
MAX_REBOOT_INTERVAL_MIN=${MAX_REBOOT_INTERVAL_MIN:-1440}
ENABLE_REBOOT=${ENABLE_REBOOT:-1}
DRY_RUN=${DRY_RUN:-0}

# Per-boot state lives in /run (tmpfs, cleared on boot); the reboot counter
# must survive a reboot, so it lives in /var/lib.
RUN_DIR=${RUN_DIR:-/run/network-watchdog}
STATE_DIR=${STATE_DIR:-/var/lib/network-watchdog}
UPTIME_FILE=${UPTIME_FILE:-/proc/uptime}

log() {
  echo "network-watchdog: $*"
}

run() {
  if [ "$DRY_RUN" = 1 ]; then
    log "DRY_RUN: would run: $*"
  else
    "$@"
  fi
}

uptime_s() {
  local up
  read -r up _ < "$UPTIME_FILE"
  echo "${up%.*}"
}

default_gateway() {
  ip route show default 2>/dev/null | awk '/^default/ {print $3; exit}'
}

can_ping() {
  ping -c 1 -W 3 "$1" > /dev/null 2>&1
}

network_up() {
  local gw target
  gw=$(default_gateway)
  # No default route at all means we are not associated with any Wi-Fi.
  [ -z "$gw" ] && return 1
  can_ping "$gw" && return 0
  for target in $PING_TARGETS; do
    can_ping "$target" && return 0
  done
  return 1
}

wifi_devices() {
  nmcli -t -f DEVICE,TYPE device 2>/dev/null | awk -F: '$2 == "wifi" {print $1}'
}

reconnect_wifi() {
  local dev found=0
  if ! command -v nmcli > /dev/null 2>&1; then
    log "nmcli not found, skipping Wi-Fi reconnect"
    return
  fi
  for dev in $(wifi_devices); do
    found=1
    log "reconnecting Wi-Fi device $dev"
    run nmcli device disconnect "$dev"
    sleep 3
    run nmcli device connect "$dev"
  done
  [ $found = 0 ] && log "no Wi-Fi device found by nmcli"
}

restart_network_manager() {
  log "restarting NetworkManager"
  run systemctl restart NetworkManager
}

reboot_count() {
  local n
  n=$(cat "$STATE_DIR/reboot_count" 2>/dev/null)
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  echo "$n"
}

# Uptime (minutes) the Pi must have before the next watchdog reboot.
required_uptime_min() {
  local n=$1 required=$MIN_UPTIME_MIN i
  for ((i = 0; i < n; i++)); do
    required=$((required * 2))
    [ "$required" -ge "$MAX_REBOOT_INTERVAL_MIN" ] && break
  done
  [ "$required" -gt "$MAX_REBOOT_INTERVAL_MIN" ] && required=$MAX_REBOOT_INTERVAL_MIN
  echo "$required"
}

main() {
  mkdir -p "$RUN_DIR" "$STATE_DIR"
  local now down_since down_min count need_min up_min
  now=$(uptime_s)

  if network_up; then
    if [ -f "$RUN_DIR/down_since" ]; then
      down_since=$(cat "$RUN_DIR/down_since")
      log "network is back after $(( (now - down_since) / 60 )) min"
    fi
    if [ "$(reboot_count)" != 0 ]; then
      log "network is back, resetting reboot counter"
    fi
    rm -f "$RUN_DIR/down_since" "$RUN_DIR"/step_*
    echo 0 > "$STATE_DIR/reboot_count"
    return 0
  fi

  if [ ! -f "$RUN_DIR/down_since" ]; then
    echo "$now" > "$RUN_DIR/down_since"
    log "network is down (no gateway or internet reachable)"
    return 0
  fi

  down_since=$(cat "$RUN_DIR/down_since")
  down_min=$(( (now - down_since) / 60 ))
  log "network has been down for $down_min min"

  if [ "$down_min" -ge "$RECONNECT_AFTER_MIN" ] && [ ! -f "$RUN_DIR/step_reconnect" ]; then
    touch "$RUN_DIR/step_reconnect"
    reconnect_wifi
    return 0
  fi

  if [ "$down_min" -ge "$RESTART_NM_AFTER_MIN" ] && [ ! -f "$RUN_DIR/step_restart_nm" ]; then
    touch "$RUN_DIR/step_restart_nm"
    restart_network_manager
    return 0
  fi

  if [ "$down_min" -ge "$REBOOT_AFTER_MIN" ]; then
    if [ "$ENABLE_REBOOT" != 1 ]; then
      log "reboot disabled (ENABLE_REBOOT=$ENABLE_REBOOT)"
      return 0
    fi
    count=$(reboot_count)
    need_min=$(required_uptime_min "$count")
    up_min=$((now / 60))
    if [ "$up_min" -lt "$need_min" ]; then
      log "not rebooting yet: uptime $up_min min < $need_min min (watchdog reboots in a row: $count)"
      return 0
    fi
    echo $((count + 1)) > "$STATE_DIR/reboot_count"
    echo "$(date -Is) reboot #$((count + 1)) after $down_min min without network" >> "$STATE_DIR/reboots.log"
    log "REBOOTING: network down for $down_min min (watchdog reboot #$((count + 1)) in a row)"
    run sync
    run systemctl reboot
  fi
  return 0
}

main "$@"
