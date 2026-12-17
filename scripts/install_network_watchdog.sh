#!/usr/bin/env bash
# Install (or remove with --remove) the optional network watchdog, which
# reconnects Wi-Fi and, as a last resort, reboots the Pi when the network has
# been gone for a while. See scripts/network_watchdog.sh for the details.
#
#   ~/BirdNET-Pi/scripts/install_network_watchdog.sh
#   ~/BirdNET-Pi/scripts/install_network_watchdog.sh --remove
set -e

SCRIPT="$(cd "$(dirname "$0")" && pwd)/network_watchdog.sh"
UNIT_DIR=/etc/systemd/system

if [ "${1:-}" = "--remove" ]; then
  sudo systemctl disable --now network-watchdog.timer 2> /dev/null || true
  sudo rm -f "$UNIT_DIR/network-watchdog.timer" "$UNIT_DIR/network-watchdog.service"
  sudo systemctl daemon-reload
  echo "Network watchdog removed. Settings in /etc/default/network-watchdog were kept."
  exit 0
fi

chmod +x "$SCRIPT"

sudo tee "$UNIT_DIR/network-watchdog.service" > /dev/null << EOF
[Unit]
Description=BirdNET-Pi network watchdog (reconnect Wi-Fi, reboot as last resort)
After=network.target NetworkManager.service

[Service]
Type=oneshot
ExecStart=$SCRIPT
EOF

sudo tee "$UNIT_DIR/network-watchdog.timer" > /dev/null << EOF
[Unit]
Description=Run the BirdNET-Pi network watchdog every 2 minutes

[Timer]
OnBootSec=5min
OnUnitActiveSec=2min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF

if [ ! -f /etc/default/network-watchdog ]; then
  sudo tee /etc/default/network-watchdog > /dev/null << 'EOF'
# Settings for ~/BirdNET-Pi/scripts/network_watchdog.sh (defaults shown).
#PING_TARGETS="1.1.1.1 8.8.8.8 9.9.9.9"
#RECONNECT_AFTER_MIN=5
#RESTART_NM_AFTER_MIN=10
#REBOOT_AFTER_MIN=20
#MIN_UPTIME_MIN=30
#MAX_REBOOT_INTERVAL_MIN=1440
#ENABLE_REBOOT=1
#DRY_RUN=0
EOF
fi

sudo systemctl daemon-reload
sudo systemctl enable --now network-watchdog.timer
echo "Network watchdog installed. Follow it with: journalctl -u network-watchdog -f"
