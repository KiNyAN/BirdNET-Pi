<?php

define('__ROOT__', dirname(dirname(__FILE__)));
require_once(__ROOT__ . '/scripts/common.php');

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
} else {
  http_response_code(404);
  echo "Error 404! No route found!";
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

function api_date_param() {
  if (!isset($_GET['date']) || $_GET['date'] === '' || $_GET['date'] === 'today') {
    return api_today();
  }
  $date = $_GET['date'];
  $parsed = DateTime::createFromFormat('Y-m-d', $date);
  if ($parsed === false || $parsed->format('Y-m-d') !== $date) {
    sendBadRequest("date must be YYYY-MM-DD");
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
