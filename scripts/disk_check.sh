#!/usr/bin/env bash
set -x

source /etc/birdnet/birdnet.conf
purge_threshold="${PURGE_THRESHOLD:-95}"

# Percentage of the disk holding EXTRACTED that is in use, without the % sign
disk_used() {
  df -P "${EXTRACTED}" | tail -n1 | awk '{print $5}' | tr -d '%'
}

# The best recording of each species is only deleted by the purge-best action
purge_recordings() {
  python3 "$HOME/BirdNET-Pi/scripts/purge_recordings.py" "$1" \
    --by-date "${EXTRACTED}/By_Date" \
    --db "$HOME/BirdNET-Pi/scripts/birds.db" \
    --exclude-file "$HOME/BirdNET-Pi/scripts/disk_check_exclude.txt" \
    --threshold "$purge_threshold" ||
    logger -t disk_check "Disk ${purge_threshold}% full but purge_recordings.py $1 failed; no recordings deleted."
}

if [ "$(disk_used)" -ge "$purge_threshold" ]; then

  case $FULL_DISK in
    purge) echo "Removing oldest data"
        purge_recordings purge
        find ~/BirdSongs/ -type d -empty -mtime +90 -delete
        find ${EXTRACTED}/By_Date/ -empty -type d -delete;;

       #rm -drfv "$(find ${EXTRACTED}/By_Date/* -maxdepth 1 -type d -prune \
        # | sort -r | tail -n1)";;
    keep) echo "Stopping Core Services"
       /usr/local/bin/stop_core_services.sh;;
  esac
fi
sleep 1
# Measure again: only escalate if the first stage did not free enough space
if [ "$(disk_used)" -ge "$purge_threshold" ]; then
  case $FULL_DISK in
    purge) echo "Removing more data"
       rm -rfv ${PROCESSED}/*;;
    keep) echo "Stopping Core Services"
       /usr/local/bin/stop_core_services.sh;;
  esac
fi
sleep 1
# Last resort: does nothing as long as there are other recordings left to delete
if [ "$FULL_DISK" = purge ] && [ "$(disk_used)" -ge "$purge_threshold" ]; then
  purge_recordings purge-best
fi
