<?php

/**
 * Readings for the dashboard's health panel (/api/v1/health). Everything is read on demand,
 * so no extra service runs on the Pi. A reading that is unavailable is null.
 * The Wi-Fi network's name is personal information and is deliberately never returned.
 */

/** Usage of the disk holding $path, measured with df like disk_check.sh does. */
function health_disk($path) {
  exec('df -Pk -- ' . escapeshellarg($path) . ' 2>/dev/null', $lines, $status);
  $fields = $status === 0 && count($lines) > 1 ? preg_split('/\s+/', trim(end($lines))) : [];
  if (count($fields) < 6) {
    return null;
  }
  return [
    "total_bytes" => (int)$fields[1] * 1024,
    "free_bytes" => (int)$fields[3] * 1024,
    "used_percent" => (int)rtrim($fields[4], '%'),
  ];
}

/** CPU temperature in degrees Celsius. */
function health_temperature($sys = '/sys') {
  $zones = glob("$sys/class/thermal/thermal_zone*") ?: [];
  $cpu = array_filter($zones, function ($zone) {
    return stripos((string)@file_get_contents("$zone/type"), 'cpu') !== false;
  });
  foreach (array_merge($cpu, $zones) as $zone) {
    $value = trim((string)@file_get_contents("$zone/temp"));
    if (is_numeric($value)) {
      return round((int)$value / 1000, 1);
    }
  }
  return null;
}

/**
 * Signal of the Wi-Fi adapter in use, or null when the Pi has none. A Pi can have both the
 * built-in adapter and a USB one; the one carrying the default route is the one in use.
 */
function health_wifi($sys = '/sys', $proc = '/proc') {
  $interfaces = array_map(function ($path) {
    return basename(dirname($path));
  }, glob("$sys/class/net/*/phy80211") ?: []);
  if (count($interfaces) === 0) {
    return null;
  }
  $routed = [];
  foreach (@file("$proc/net/route") ?: [] as $line) {
    $fields = preg_split('/\s+/', trim($line));
    if (count($fields) > 6 && $fields[1] === '00000000' && in_array($fields[0], $interfaces)) {
      $routed[$fields[0]] = (int)$fields[6];
    }
  }
  asort($routed);
  $up = array_filter($interfaces, function ($name) use ($sys) {
    return trim((string)@file_get_contents("$sys/class/net/$name/operstate")) === 'up';
  });
  $candidates = array_merge(array_keys($routed), array_values($up));
  if (count($candidates) === 0) {
    return ["connected" => false, "signal_dbm" => null, "signal_percent" => null];
  }
  $interface = $candidates[0];
  $dbm = health_wifi_dbm($interface, $proc);
  return [
    "connected" => true,
    "signal_dbm" => $dbm,
    // Only NetworkManager's own percentage is left when neither the kernel nor iw gives dBm.
    "signal_percent" => $dbm === null ? health_wifi_percent($interface) : null,
  ];
}

function health_wifi_dbm($interface, $proc = '/proc') {
  $name = preg_quote($interface, '/');
  if (preg_match("/^\s*$name:\s+\S+\s+\S+\s+(-?\d+)/m", (string)@file_get_contents("$proc/net/wireless"), $matches)) {
    $dbm = (int)$matches[1];
    if ($dbm < 0 && $dbm > -120) {
      return $dbm;
    }
  }
  $link = (string)shell_exec('iw dev ' . escapeshellarg($interface) . ' link 2>/dev/null');
  return preg_match('/signal:\s*(-\d+)/', $link, $matches) ? (int)$matches[1] : null;
}

function health_wifi_percent($interface) {
  $list = (string)shell_exec('nmcli -t -f ACTIVE,SIGNAL device wifi list ifname ' . escapeshellarg($interface) . ' --rescan no 2>/dev/null');
  return preg_match('/^yes:(\d+)$/m', $list, $matches) ? (int)$matches[1] : null;
}

/**
 * Unix time at which the microphone last delivered sound, or null when unknown. The recording
 * in progress is written to continuously, so its modification time is normally "now". Analysed
 * recordings are deleted; analyzing_now.txt then still names the last one.
 */
function health_last_recording($stream_dir, $recording_length) {
  clearstatcache();
  $last = null;
  foreach (@scandir($stream_dir) ?: [] as $name) {
    // A file holding only the 44 byte WAV header has no sound in it.
    if (substr($name, -4) === '.wav' && @filesize("$stream_dir/$name") > 44) {
      $last = max($last ?? 0, (int)@filemtime("$stream_dir/$name"));
    }
  }
  $analyzed = basename(trim((string)@file_get_contents("$stream_dir/analyzing_now.txt")));
  if (preg_match('/^(\d{4}-\d\d-\d\d)-birdnet-(?:RTSP_\d+-)?(\d\d:\d\d:\d\d)\.wav$/', $analyzed, $matches)) {
    $start = strtotime("$matches[1] $matches[2]");
    if ($start !== false) {
      $last = max($last ?? 0, $start + $recording_length);
    }
  }
  return $last;
}
