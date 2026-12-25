#!/usr/bin/env bash
# Install (or remove with --remove) the optional nightly backup, which another
# computer fetches over SSH. See docs/backup.md (Danish).
#
#   ~/BirdNET-Pi/scripts/install_pi_backup.sh
#   ~/BirdNET-Pi/scripts/install_pi_backup.sh --add-key 'ssh-ed25519 AAAA... name'
#   ~/BirdNET-Pi/scripts/install_pi_backup.sh --remove
#
# A key added with --add-key can only fetch backups, not log in.
set -e

SCRIPT="$(cd "$(dirname "$0")" && pwd)/pi_backup.py"
UNIT_DIR=/etc/systemd/system
KEYS="$HOME/.ssh/authorized_keys"

if [ "$EUID" -eq 0 ]; then
  echo "Run this as the BirdNET-Pi user, not as root." >&2
  exit 1
fi

if [ "${1:-}" = "--remove" ]; then
  sudo systemctl disable --now birdnet-backup.timer 2> /dev/null || true
  sudo rm -f "$UNIT_DIR/birdnet-backup.timer" "$UNIT_DIR/birdnet-backup.service"
  sudo systemctl daemon-reload
  [ -f "$KEYS" ] && sed -i '/pi_backup\.py serve/d' "$KEYS"
  rm -f "$(dirname "$SCRIPT")/pi_backup_status.json"
  echo "Backup removed. The backups in ~/BirdSongs/Backup were kept."
  exit 0
fi

KEY=""
if [ "${1:-}" = "--add-key" ]; then
  KEY="${2:-}"
  if ! [[ "$KEY" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]]; then
    echo "Not a valid ssh-ed25519 public key." >&2
    exit 1
  fi
fi

sudo tee "$UNIT_DIR/birdnet-backup.service" > /dev/null << EOF
[Unit]
Description=BirdNET-Pi nightly backup of the database and settings

[Service]
Type=oneshot
User=$USER
Nice=19
IOSchedulingClass=idle
ExecStart=/usr/bin/python3 $SCRIPT create
EOF

sudo tee "$UNIT_DIR/birdnet-backup.timer" > /dev/null << EOF
[Unit]
Description=Run the BirdNET-Pi backup every night

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
/usr/bin/python3 "$SCRIPT" create
sudo systemctl enable --now birdnet-backup.timer

if [ -n "$KEY" ]; then
  mkdir -p "$HOME/.ssh"
  chmod 700 "$HOME/.ssh"
  touch "$KEYS"
  chmod 600 "$KEYS"
  grep -vF "$(cut -d' ' -f2 <<< "$KEY")" "$KEYS" > "$KEYS.new" || true
  # A last line without a newline would otherwise swallow the new key
  [ -s "$KEYS.new" ] && [ -n "$(tail -c1 "$KEYS.new")" ] && echo >> "$KEYS.new"
  echo "restrict,command=\"/usr/bin/python3 $SCRIPT serve\" $KEY" >> "$KEYS.new"
  chmod 600 "$KEYS.new"
  mv "$KEYS.new" "$KEYS"
  echo "The key can now fetch backups (and nothing else)."
fi
echo "Backup installed. It runs every night at 03:30. Log: journalctl -u birdnet-backup"
