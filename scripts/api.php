<?php

define('__ROOT__', dirname(dirname(__FILE__)));
require_once(__ROOT__ . '/scripts/common.php');
require_once(__ROOT__ . '/scripts/station_health.php');
require_once(__ROOT__ . '/scripts/activity_patterns.php');
require_once(__ROOT__ . '/scripts/reference_sounds.php');

$config = get_config();
$requestUri = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$requestMethod = $_SERVER['REQUEST_METHOD'];

// Read-only API: allow other devices on the LAN (e.g. a kiosk display) to fetch it.
header('Access-Control-Allow-Origin: *');

if ($requestMethod === 'OPTIONS') {
  header('Access-Control-Allow-Methods: GET, OPTIONS');
  http_response_code(204);
  exit;
}

if ($requestMethod === 'POST' && $requestUri === '/api/v1/recordings/delete') {
  delete_recording();
  exit;
}

if ($requestMethod !== 'GET') {
  sendResponse405();
}

if (preg_match('#^/api/v1/image/(\S+)$#', $requestUri, $matches)) {
  if ($config["IMAGE_PROVIDER"] === 'FLICKR') {
    $image_provider = new Flickr();
  } else {
    $image_provider = new Wikipedia();
  }
  $sci_name = urldecode($matches[1]);
  $result = $image_provider->get_image($sci_name);

  if ($result == false) {
    http_response_code(404);
    echo "Error 404! No image found!";
  } else {
    http_response_code(200);
    header('Content-Type: application/json');
    echo json_encode([
      "status" => "success",
      "message" => "successfully image data from database",
      "data" => $result
    ]);
  }
} elseif ($requestUri === '/api/v1/summary') {
  $summary = get_summary();
  $latest = api_query('SELECT Date, Time, Com_Name, Sci_Name, Confidence, File_Name FROM detections ORDER BY Date DESC, Time DESC LIMIT 1');
  sendJson([
    "date" => api_today(),
    "today_count" => (int)$summary['todaycount'],
    "hour_count" => (int)$summary['hourcount'],
    "today_species" => (int)$summary['speciestally'],
    "total_count" => (int)$summary['totalcount'],
    "total_species" => (int)$summary['totalspeciestally'],
    "latest" => count($latest) ? format_detection($latest[0]) : null,
    "site_name" => get_sitename(),
    "min_confidence" => isset($config['CONFIDENCE']) ? (float)$config['CONFIDENCE'] : null,
  ]);
} elseif ($requestUri === '/api/v1/detections') {
  $date = api_date_param();
  $limit = api_int_param('limit', 50, 1, 500);
  $offset = api_int_param('offset', 0, 0, 1000000);
  $min_conf = api_float_param('min_confidence', 0.0);
  $params = [':date' => $date, ':min_conf' => $min_conf, ':limit' => $limit, ':offset' => $offset];
  $species_filter = '';
  if (isset($_GET['species']) && $_GET['species'] !== '') {
    $species_filter = 'AND Sci_Name = :sci_name';
    $params[':sci_name'] = $_GET['species'];
  }
  $rows = api_query("SELECT Date, Time, Com_Name, Sci_Name, Confidence, File_Name FROM detections
                     WHERE Date = :date AND Confidence >= :min_conf $species_filter
                     ORDER BY Time DESC LIMIT :limit OFFSET :offset", $params);
  sendJson(["date" => $date, "detections" => array_map('format_detection', $rows)]);
} elseif ($requestUri === '/api/v1/species') {
  $date = api_date_param();
  $min_conf = api_float_param('min_confidence', 0.0);
  $rows = api_query('SELECT Com_Name, Sci_Name, COUNT(*) AS Count, MAX(Confidence) AS MaxConfidence,
                            MIN(Time) AS FirstTime, MAX(Time) AS LastTime
                     FROM detections WHERE Date = :date AND Confidence >= :min_conf
                     GROUP BY Sci_Name ORDER BY Count DESC, Com_Name ASC',
                    [':date' => $date, ':min_conf' => $min_conf]);
  $species = array_map(function ($row) {
    return [
      "common_name" => $row['Com_Name'],
      "scientific_name" => $row['Sci_Name'],
      "count" => (int)$row['Count'],
      "max_confidence" => round((float)$row['MaxConfidence'], 4),
      "first_time" => $row['FirstTime'],
      "last_time" => $row['LastTime'],
    ];
  }, $rows);
  sendJson(["date" => $date, "species" => $species]);
} elseif ($requestUri === '/api/v1/backup') {
  sendJson(get_backup_status());
} elseif ($requestUri === '/api/v1/species/all') {
  // Summary of every species still in the database, optionally only since a date.
  $min_conf = api_float_param('min_confidence', 0.0);
  $params = [':min_conf' => $min_conf];
  $since_filter = '';
  if (isset($_GET['since']) && $_GET['since'] !== '' && $_GET['since'] !== 'all') {
    $since = $_GET['since'];
    $parsed = DateTime::createFromFormat('Y-m-d', $since);
    if ($parsed === false || $parsed->format('Y-m-d') !== $since) {
      sendBadRequest("since must be YYYY-MM-DD");
    }
    $since_filter = 'AND Date >= :since';
    $params[':since'] = $since;
  }
  $rows = api_query("SELECT Sci_Name, MAX(Com_Name) AS Com_Name, COUNT(*) AS Count, COUNT(DISTINCT Date) AS Days,
                            MIN(Date || ' ' || Time) AS First, MAX(Date || ' ' || Time) AS Last,
                            MAX(Confidence) AS MaxConfidence, AVG(Confidence) AS AvgConfidence
                     FROM detections WHERE Confidence >= :min_conf $since_filter
                     GROUP BY Sci_Name ORDER BY Count DESC, Com_Name ASC", $params);
  // When the species was first heard at all (ignoring "since"), to mark new arrivals.
  $first_ever = [];
  foreach (api_query('SELECT Sci_Name, MIN(Date) AS FirstDate FROM detections WHERE Confidence >= :min_conf GROUP BY Sci_Name',
                     [':min_conf' => $min_conf]) as $row) {
    $first_ever[$row['Sci_Name']] = $row['FirstDate'];
  }
  $range = api_query("SELECT MIN(Date) AS First, MAX(Date) AS Last, COUNT(DISTINCT Date) AS Days
                      FROM detections WHERE Confidence >= :min_conf $since_filter", $params);
  $total = 0;
  $species = array_map(function ($row) use (&$total, $first_ever) {
    $total += (int)$row['Count'];
    return [
      "common_name" => $row['Com_Name'],
      "scientific_name" => $row['Sci_Name'],
      "count" => (int)$row['Count'],
      "days" => (int)$row['Days'],
      "first" => $row['First'],
      "last" => $row['Last'],
      "first_ever" => $first_ever[$row['Sci_Name']] ?? substr($row['First'], 0, 10),
      "max_confidence" => round((float)$row['MaxConfidence'], 4),
      "avg_confidence" => round((float)$row['AvgConfidence'], 4),
    ];
  }, $rows);
  sendJson([
    "since" => $params[':since'] ?? 'all',
    "first_date" => $range[0]['First'],
    "last_date" => $range[0]['Last'],
    "days" => (int)$range[0]['Days'],
    "total_count" => $total,
    "species" => $species,
  ]);
} elseif ($requestUri === '/api/v1/achievements') {
  // Every species ever detected with its highest-confidence detection, plus the species
  // BirdNET's location model expects here during the year that are still missing.
  // SQLite takes the other columns from the row holding MAX(Confidence).
  $records = api_query('SELECT Sci_Name, Com_Name, Date, Time, File_Name, MAX(Confidence) AS Confidence
                        FROM detections GROUP BY Sci_Name ORDER BY Confidence DESC');
  $totals = [];
  foreach (api_query('SELECT Sci_Name, COUNT(*) AS Count, MIN(Date) AS FirstDate FROM detections GROUP BY Sci_Name') as $row) {
    $totals[$row['Sci_Name']] = $row;
  }
  $possible = get_possible_species();
  $expected = $possible === null ? [] : array_column($possible, null, 'scientific_name');
  $found = [];
  foreach ($records as $row) {
    $sci_name = $row['Sci_Name'];
    $rec = format_detection($row);
    $rec['file_exists'] = file_exists('.' . rawurldecode($rec['clip_url']));
    $rec['count'] = (int)$totals[$sci_name]['Count'];
    $rec['first_date'] = $totals[$sci_name]['FirstDate'];
    $rec['expected'] = $possible === null ? null : isset($expected[$sci_name]);
    $found[] = $rec;
    unset($expected[$sci_name]);
  }
  sendJson([
    "found" => $found,
    // null when the list of possible species could not be computed
    "missing" => $possible === null ? null : array_values($expected),
  ]);
} elseif ($requestUri === '/api/v1/health') {
  // Free disk space, temperature, Wi-Fi signal and time since the last recording.
  set_timezone();
  $length = isset($config['RECORDING_LENGTH']) ? (int)$config['RECORDING_LENGTH'] : 0;
  $length = $length > 0 ? $length : 15;
  $last = health_last_recording($config['RECS_DIR'] . '/StreamData', $length);
  $source = 'recording';
  if ($last === null) {
    // StreamData is in RAM and empty after a restart: the latest detection is then the last sign of life.
    $latest = api_query('SELECT Date, Time FROM detections ORDER BY Date DESC, Time DESC LIMIT 1');
    $time = count($latest) ? strtotime($latest[0]['Date'] . ' ' . $latest[0]['Time']) : false;
    $last = $time === false ? null : $time;
    $source = $last === null ? null : 'detection';
  }
  $disk = health_disk('.');
  if ($disk !== null) {
    $threshold = isset($config['PURGE_THRESHOLD']) ? (int)$config['PURGE_THRESHOLD'] : 0;
    $disk['threshold_percent'] = $threshold > 0 ? $threshold : 95;
    // At the threshold disk_check.sh either deletes old recordings or stops recording.
    $disk['when_full'] = isset($config['FULL_DISK']) && $config['FULL_DISK'] === 'keep' ? 'stop' : 'purge';
  }
  sendJson([
    "disk" => $disk,
    "temperature_c" => health_temperature(),
    "wifi" => health_wifi(),
    "recording" => [
      // An age rather than a time, so the viewing device's clock does not matter.
      "age_seconds" => $last === null ? null : max(0, time() - $last),
      "source" => $source,
      "length_seconds" => $length,
    ],
  ]);
} elseif ($requestUri === '/api/v1/hourly') {
  $date = api_date_param();
  $min_conf = api_float_param('min_confidence', 0.0);
  $rows = api_query("SELECT CAST(substr(Time, 1, 2) AS INTEGER) AS Hour, COUNT(*) AS Count
                     FROM detections WHERE Date = :date AND Confidence >= :min_conf
                     GROUP BY Hour ORDER BY Hour", [':date' => $date, ':min_conf' => $min_conf]);
  $hours = array_fill(0, 24, 0);
  foreach ($rows as $row) {
    $hour = (int)$row['Hour'];
    if ($hour >= 0 && $hour < 24) {
      $hours[$hour] = (int)$row['Count'];
    }
  }
  sendJson(["date" => $date, "hours" => $hours]);
} elseif ($requestUri === '/api/v1/recordings') {
  // All recordings of one species, across all days unless a date is given.
  if (!isset($_GET['species']) || $_GET['species'] === '') {
    sendBadRequest("species is required");
  }
  $params = [':sci_name' => $_GET['species'], ':min_conf' => api_float_param('min_confidence', 0.0)];
  $date_filter = '';
  if (isset($_GET['date']) && $_GET['date'] !== '' && $_GET['date'] !== 'all') {
    $date_filter = 'AND Date = :date';
    $params[':date'] = api_date_param();
  }
  $where = "WHERE Sci_Name = :sci_name AND Confidence >= :min_conf $date_filter";
  $stats = api_query("SELECT COUNT(*) AS Count, MIN(Date || ' ' || Time) AS First, MAX(Date || ' ' || Time) AS Last,
                             MAX(Confidence) AS MaxConfidence, MAX(Com_Name) AS Com_Name
                      FROM detections $where", $params);
  $order = (isset($_GET['sort']) && $_GET['sort'] === 'confidence') ? 'Confidence DESC, Date DESC, Time DESC' : 'Date DESC, Time DESC';
  $params[':limit'] = api_int_param('limit', 30, 1, 200);
  $params[':offset'] = api_int_param('offset', 0, 0, 1000000);
  $rows = api_query("SELECT Date, Time, Com_Name, Sci_Name, Confidence, File_Name FROM detections $where
                     ORDER BY $order LIMIT :limit OFFSET :offset", $params);
  $recordings = array_map(function ($row) {
    $rec = format_detection($row);
    // Old clips can be purged by BirdNET-Pi's disk / per-species cleanup.
    $rec['file_exists'] = file_exists('.' . rawurldecode($rec['clip_url']));
    return $rec;
  }, $rows);
  sendJson([
    "scientific_name" => $_GET['species'],
    "common_name" => $stats[0]['Com_Name'],
    "total" => (int)$stats[0]['Count'],
    "first" => $stats[0]['First'],
    "last" => $stats[0]['Last'],
    "max_confidence" => round((float)$stats[0]['MaxConfidence'], 4),
    "date" => $params[':date'] ?? 'all',
    "recordings" => $recordings,
  ]);
} elseif ($requestUri === '/api/v1/rhythm') {
  // Detections of one species per hour of the day, compared with sunrise and sunset.
  if (!isset($_GET['species']) || $_GET['species'] === '') {
    sendBadRequest("species is required");
  }
  set_timezone();
  $from = isset($_GET['from']) && $_GET['from'] !== '' ? api_date_param('from') : '0000-00-00';
  $to = isset($_GET['to']) && $_GET['to'] !== '' ? api_date_param('to') : '9999-12-31';
  $rows = api_query('SELECT Date, CAST(substr(Time, 1, 2) AS INTEGER) AS Hour, COUNT(*) AS Count, MIN(Time) AS First
                     FROM detections WHERE Sci_Name = :sci_name AND Confidence >= :min_conf AND Date BETWEEN :from AND :to
                     GROUP BY Date, Hour ORDER BY Date, Hour',
                    [':sci_name' => $_GET['species'], ':min_conf' => api_float_param('min_confidence', 0.0), ':from' => $from, ':to' => $to]);
  $recorded = api_query('SELECT COUNT(DISTINCT Date) AS Days FROM detections WHERE Date BETWEEN :from AND :to', [':from' => $from, ':to' => $to]);
  $months = api_query('SELECT DISTINCT substr(Date, 1, 7) AS Month FROM detections WHERE Sci_Name = :sci_name ORDER BY Month DESC',
                      [':sci_name' => $_GET['species']]);
  sendJson(array_merge(
    ["scientific_name" => $_GET['species'], "recorded_days" => (int)$recorded[0]['Days'], "months" => array_column($months, 'Month')],
    build_rhythm($rows, $config['LATITUDE'] ?? null, $config['LONGITUDE'] ?? null)
  ));
} elseif ($requestUri === '/api/v1/reference') {
  // Recordings of a species by others, from xeno-canto, to compare one's own with.
  $sci_name = $_GET['species'] ?? '';
  if (!is_string($sci_name) || !preg_match('/^[A-Z][a-z-]+ [a-z-]+$/D', $sci_name)) {
    sendBadRequest("species must be a scientific name");
  }
  $key = trim((string)($config['XENO_CANTO_API_KEY'] ?? ''));
  if ($key === '') {
    sendJson(["status" => "no_key", "xc_name" => null, "recordings" => []]);
    exit;
  }
  // Don't hold up this browser's other requests while waiting for xeno-canto.
  session_write_close();
  try {
    $result = reference_sounds($sci_name, function ($query) use ($key) {
      return reference_fetch($query, $key);
    });
    sendJson(array_merge(["status" => "ok"], $result));
  } catch (ReferenceError $e) {
    sendJson(["status" => $e->getMessage(), "xc_name" => null, "recordings" => []]);
  }
} elseif ($requestUri === '/api/v1/calendar') {
  // On how many days of each ISO week every species was heard.
  set_timezone();
  $today = api_today();
  $year = api_int_param('year', (int)date('o', strtotime($today)), 2000, 2200);
  list($from, $to) = calendar_range($year);
  $all_dates = array_column(api_query("SELECT DISTINCT Date FROM detections WHERE Date LIKE '____-__-__' ORDER BY Date"), 'Date');
  $dates = array_values(array_filter($all_dates, function ($date) use ($from, $to) {
    return $date >= $from && $date <= $to;
  }));
  $rows = api_query('SELECT Sci_Name, MAX(Com_Name) AS Com_Name, Date, COUNT(*) AS Count FROM detections
                     WHERE Date BETWEEN :from AND :to AND Confidence >= :min_conf
                     GROUP BY Sci_Name, Date ORDER BY Date',
                    [':from' => $from, ':to' => $to, ':min_conf' => api_float_param('min_confidence', 0.0)]);
  sendJson(array_merge(["today" => $today, "years" => calendar_years($all_dates)], build_calendar($year, $dates, $rows)));
} else {
  http_response_code(404);
  echo "Error 404! No route found!";
}

/**
 * Deletes one detection: its database row, audio clip and spectrogram.
 * Uses the same authentication as the rest of BirdNET-Pi's editing features
 * (user "birdnet" + the web password from Settings). Expects a JSON body
 * {"date": "YYYY-MM-DD", "file_name": "..."}; requiring a JSON content type
 * means a cross-site form cannot trigger it.
 */
function delete_recording() {
  header('Content-Type: application/json');
  $content_type = isset($_SERVER['CONTENT_TYPE']) ? $_SERVER['CONTENT_TYPE'] : '';
  if (stripos($content_type, 'application/json') !== 0) {
    http_response_code(415);
    echo json_encode(["message" => "Content-Type must be application/json"]);
    return;
  }
  if (!is_authenticated()) {
    header('WWW-Authenticate: Basic realm="BirdNET-Pi"');
    http_response_code(401);
    echo json_encode(["message" => "Authentication required"]);
    return;
  }
  $body = json_decode(file_get_contents('php://input'), true);
  $date = is_array($body) && isset($body['date']) ? (string)$body['date'] : '';
  $file_name = is_array($body) && isset($body['file_name']) ? (string)$body['file_name'] : '';
  $parsed = DateTime::createFromFormat('Y-m-d', $date);
  if ($parsed === false || $parsed->format('Y-m-d') !== $date || $file_name === ''
      || strpos($file_name, '/') !== false || strpos($file_name, '..') !== false) {
    sendBadRequest("date (YYYY-MM-DD) and file_name are required");
  }

  $rows = api_query('SELECT Date, Time, Com_Name, Sci_Name, Confidence, File_Name FROM detections
                     WHERE Date = :date AND File_Name = :file_name LIMIT 1',
                    [':date' => $date, ':file_name' => $file_name]);
  if (count($rows) === 0) {
    http_response_code(404);
    echo json_encode(["message" => "Recording not found"]);
    return;
  }
  $rec = format_detection($rows[0]);
  $clip = realpath('.') . rawurldecode($rec['clip_url']);

  // Files belong to the BirdNET user; remove them the same way play.php does.
  $failed = [];
  foreach ([$clip, $clip . '.png'] as $path) {
    if (file_exists($path)) {
      exec('sudo rm -f -- ' . escapeshellarg($path) . ' 2>&1', $output, $status);
      if ($status !== 0 || file_exists($path)) {
        $failed[] = basename($path);
      }
    }
  }
  if (count($failed) > 0) {
    http_response_code(500);
    echo json_encode(["message" => "Could not delete: " . implode(', ', $failed)]);
    return;
  }

  $db = new SQLite3('./scripts/birds.db', SQLITE3_OPEN_READWRITE);
  $db->busyTimeout(5000);
  $statement = $db->prepare('DELETE FROM detections WHERE Date = :date AND File_Name = :file_name');
  if ($statement === false) {
    http_response_code(503);
    echo json_encode(["message" => "Database is busy"]);
    return;
  }
  $statement->bindValue(':date', $date, SQLITE3_TEXT);
  $statement->bindValue(':file_name', $file_name, SQLITE3_TEXT);
  $result = $statement->execute();
  $deleted = $result === false ? 0 : $db->changes();
  $db->close();
  if ($result === false) {
    http_response_code(500);
    echo json_encode(["message" => "Database delete failed"]);
    return;
  }
  echo json_encode(["status" => "deleted", "rows" => $deleted, "date" => $date, "file_name" => $file_name]);
}

/**
 * Species BirdNET's location model expects here at some point during the year, or null on failure.
 * scripts/possible_species.py computes them from the coordinates in birdnet.conf. That loads
 * Python and a model, so the result is cached until the configuration or the script changes.
 */
function get_possible_species() {
  $script = __ROOT__ . '/scripts/possible_species.py';
  $cache = __ROOT__ . '/scripts/possible_species.json';
  $is_fresh = function () use ($script, $cache) {
    clearstatcache();
    return file_exists($cache) && filemtime($cache) >= max(filemtime('/etc/birdnet/birdnet.conf'), filemtime($script));
  };
  if (!$is_fresh()) {
    // Don't hold up this browser's other requests while the model runs.
    session_write_close();
    // Several screens may ask at once; one run at a time is enough for a Pi with little memory.
    $lock = fopen(sys_get_temp_dir() . '/birdnet_possible_species.lock', 'c');
    if ($lock !== false) {
      flock($lock, LOCK_EX);
    }
    if (!$is_fresh()) {
      exec('sudo -u ' . escapeshellarg(get_user()) . ' timeout 60 ' . escapeshellarg(__ROOT__ . '/birdnet/bin/python3') . ' '
           . escapeshellarg($script) . ' 2>&1', $output, $status);
      if ($status !== 0) {
        syslog(LOG_ERR, 'possible_species.py failed: ' . implode(' ', array_slice($output, -3)));
      }
    }
    if ($lock !== false) {
      fclose($lock);
    }
    if (!$is_fresh()) {
      return null;
    }
  }
  $species = json_decode(file_get_contents($cache), true);
  if (!is_array($species)) {
    return null;
  }
  // Species the user has excluded are never recorded, so they cannot be found.
  $included = api_species_list('include_species_list.txt');
  $excluded = api_species_list('exclude_species_list.txt');
  return array_values(array_filter($species, function ($row) use ($included, $excluded) {
    $sci_name = $row['scientific_name'];
    return !isset($excluded[$sci_name]) && (count($included) === 0 || isset($included[$sci_name]));
  }));
}

/** When the nightly backup (scripts/pi_backup.py) last ran and was last fetched by another computer, in Unix time. */
function get_backup_status() {
  $file = __ROOT__ . '/scripts/pi_backup_status.json';
  $status = file_exists($file) ? json_decode(file_get_contents($file), true) : null;
  if (!is_array($status)) {
    return ["configured" => false, "last_backup" => null, "last_fetched" => null, "warning" => null];
  }
  $created = $status['last_backup'] ?? null;
  $fetched = $status['last_fetched'] ?? null;
  $older_than = function ($time, $days) {
    return $time < time() - $days * 86400;
  };
  $warning = null;
  if ($older_than($created ?? $status['installed'], 3)) {
    $warning = 'not_created';
  } elseif ($older_than($fetched ?? $status['installed'], 14)) {
    $warning = $fetched === null ? 'never_fetched' : 'not_fetched';
  }
  return ["configured" => true, "last_backup" => $created, "last_fetched" => $fetched, "warning" => $warning];
}

/** Scientific names (as keys) in one of BirdNET-Pi's "Sci name_Common name" list files. */
function api_species_list($file_name) {
  $path = __ROOT__ . '/' . $file_name;
  $names = [];
  if (file_exists($path)) {
    foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
      $names[explode('_', trim($line))[0]] = true;
    }
  }
  return $names;
}

function sendResponse405() {
  http_response_code(405);
  echo json_encode(["message" => "Method Not Allowed"]);
  exit;
}

function sendJson($data) {
  http_response_code(200);
  header('Content-Type: application/json');
  header('Cache-Control: no-store');
  echo json_encode($data);
}

function sendBadRequest($message) {
  http_response_code(400);
  header('Content-Type: application/json');
  echo json_encode(["message" => $message]);
  exit;
}

function api_today() {
  $rows = api_query("SELECT DATE('now', 'localtime') AS Today");
  return $rows[0]['Today'];
}

function api_date_param($name = 'date') {
  if (!isset($_GET[$name]) || $_GET[$name] === '' || $_GET[$name] === 'today') {
    return api_today();
  }
  $date = $_GET[$name];
  $parsed = DateTime::createFromFormat('Y-m-d', $date);
  if ($parsed === false || $parsed->format('Y-m-d') !== $date) {
    sendBadRequest("$name must be YYYY-MM-DD");
  }
  return $date;
}

function api_int_param($name, $default, $min, $max) {
  if (!isset($_GET[$name]) || !is_numeric($_GET[$name])) {
    return $default;
  }
  return max($min, min($max, intval($_GET[$name])));
}

function api_float_param($name, $default) {
  if (!isset($_GET[$name]) || !is_numeric($_GET[$name])) {
    return $default;
  }
  return max(0.0, min(1.0, floatval($_GET[$name])));
}

function api_query($sql, $params = []) {
  $db = get_db();
  $statement = $db->prepare($sql);
  if ($statement === false) {
    http_response_code(503);
    header('Content-Type: application/json');
    header('Retry-After: 1');
    echo json_encode(["message" => "Database is busy"]);
    exit;
  }
  foreach ($params as $key => $value) {
    $type = is_int($value) ? SQLITE3_INTEGER : (is_float($value) ? SQLITE3_FLOAT : SQLITE3_TEXT);
    $statement->bindValue($key, $value, $type);
  }
  $result = $statement->execute();
  $rows = [];
  while ($result !== false && ($row = $result->fetchArray(SQLITE3_ASSOC)) !== false) {
    $rows[] = $row;
  }
  return $rows;
}

function format_detection($row) {
  // Same folder naming as todays_detections.php: spaces -> '_', apostrophes removed.
  $comname = str_replace("'", '', str_replace(' ', '_', $row['Com_Name']));
  $clip = '/By_Date/' . $row['Date'] . '/' . rawurlencode($comname) . '/' . rawurlencode($row['File_Name']);
  return [
    "date" => $row['Date'],
    "time" => $row['Time'],
    "common_name" => $row['Com_Name'],
    "scientific_name" => $row['Sci_Name'],
    "confidence" => round((float)$row['Confidence'], 4),
    "file_name" => $row['File_Name'],
    "clip_url" => $clip,
    "spectrogram_url" => $clip . '.png',
  ];
}
