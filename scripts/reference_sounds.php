<?php

/**
 * Reference recordings of a species from xeno-canto.org for the dashboard (/api/v1/reference).
 * The search needs an API key, so the Pi makes it and only passes on the result: the key
 * (XENO_CANTO_API_KEY in birdnet.conf) never reaches the browser. Nothing is stored, and the
 * browser plays the sound directly from xeno-canto.
 */

define('REFERENCE_API', 'https://xeno-canto.org/api/3/recordings');
define('REFERENCE_KINDS', ['song', 'call', 'drumming']);
define('REFERENCE_PER_KIND', 2);

/**
 * Where to look, nearest first: Denmark and its neighbours, Europe, the world. The box is fixed
 * on purpose, so that the station's own position is never sent to xeno-canto.
 */
define('REFERENCE_AREAS', ['near' => 'box:53,7,60,17', 'europe' => 'area:europe', 'world' => '']);

/**
 * Finds a few quality A recordings per kind of sound. $fetch takes a query and returns xeno-canto's
 * decoded answer; it throws ReferenceError when there is none.
 */
function reference_sounds($sci_name, $fetch) {
  list($genus, $epithet) = explode(' ', $sci_name);
  $species = "gen:$genus sp:$epithet grp:birds";
  $found = [];
  $xc_name = null;
  foreach (REFERENCE_AREAS as $area => $filter) {
    $answer = $fetch(trim("$species q:A len:3-90 $filter"));
    $rows = reference_of_species($answer, $genus, $epithet);
    $found = array_merge($found, reference_format($rows, $area));
    if (reference_has($found, 'song') && reference_has($found, 'call')) {
      break;
    }
  }
  if (count($found) === 0) {
    // xeno-canto may use another genus (e.g. Coloeus for Corvus monedula). The second part of the
    // name is then only trusted if a single European bird species has it.
    $rows = $fetch("sp:$epithet grp:birds q:A len:3-90 area:europe")['recordings'] ?? [];
    $rows = array_values(array_filter($rows, function ($row) use ($epithet) {
      return strcasecmp($row['sp'] ?? '', $epithet) === 0;
    }));
    $genera = array_values(array_unique(array_column($rows, 'gen')));
    if (count($genera) === 1) {
      $found = reference_format($rows, 'europe');
      $xc_name = count($found) ? "$genera[0] $epithet" : null;
    }
  }
  return ["xc_name" => $xc_name, "recordings" => reference_pick($found)];
}

/** Drops partial matches, as "sp:major" could also find a longer name. */
function reference_of_species($answer, $genus, $epithet) {
  return array_values(array_filter($answer['recordings'] ?? [], function ($row) use ($genus, $epithet) {
    return strcasecmp($row['gen'] ?? '', $genus) === 0 && strcasecmp($row['sp'] ?? '', $epithet) === 0;
  }));
}

/** Whether there are enough recordings of a kind, each by a different person. */
function reference_has($found, $kind) {
  $people = [];
  foreach ($found as $rec) {
    if ($rec['kind'] === $kind) {
      $people[$rec['recordist']] = true;
    }
  }
  return count($people) >= REFERENCE_PER_KIND;
}

/** Turns xeno-canto's rows into ours, leaving out those without playable sound or a known kind. */
function reference_format($rows, $area) {
  $out = [];
  foreach ($rows as $row) {
    $id = (string)($row['id'] ?? '');
    // "file" is empty for species whose recordings are restricted
    if (!ctype_digit($id) || empty($row['file'])) {
      continue;
    }
    // Skip recordings whose identification is questioned or unconfirmed.
    if (($row['status'] ?? 'identified') !== 'identified') {
      continue;
    }
    $types = array_map('trim', explode(',', strtolower($row['type'] ?? '')));
    $kinds = array_values(array_intersect(REFERENCE_KINDS, $types));
    if (count($kinds) === 0) {
      continue;
    }
    $background = array_filter($row['also'] ?? []);
    $out[] = [
      "id" => $id,
      "kind" => $kinds[0],
      "area" => $area,
      // A recording of one kind of sound, by one species, is the easiest to compare with.
      "clean" => count($types) === 1 && count($background) === 0,
      "seconds" => reference_seconds($row['length'] ?? ''),
      "country" => (string)($row['cnt'] ?? ''),
      "recordist" => (string)($row['rec'] ?? ''),
      "license_url" => reference_url($row['lic'] ?? ''),
      "page_url" => "https://xeno-canto.org/$id",
      "audio_url" => "https://xeno-canto.org/$id/download",
      "spectrogram_url" => reference_url($row['sono']['med'] ?? ($row['sono']['small'] ?? '')),
      "full_spectrogram_url" => reference_url($row['sono']['large'] ?? ''),
    ];
  }
  return $out;
}

/** An https URL, also from xeno-canto's protocol-relative ones; null for anything else. */
function reference_url($url) {
  $url = is_string($url) ? $url : '';
  if (strpos($url, '//') === 0) {
    $url = "https:$url";
  }
  return strpos($url, 'https://') === 0 ? $url : null;
}

/** Seconds in a length such as "0:27" or "1:02:03". */
function reference_seconds($length) {
  $seconds = 0;
  foreach (explode(':', $length) as $part) {
    $seconds = $seconds * 60 + (int)$part;
  }
  return $seconds;
}

/**
 * The best few of each kind, preferably by different people: one person's recordings can be of the
 * same bird, or even the same sound uploaded twice. Then clean ones come first, then people not yet
 * used for another kind, then the nearest, then those closest to 20 seconds.
 */
function reference_pick($found) {
  $areas = array_keys(REFERENCE_AREAS);
  $picked = [];
  foreach (REFERENCE_KINDS as $kind) {
    $seen = [];
    while (count($seen) < REFERENCE_PER_KIND) {
      $best = null;
      $best_rank = null;
      foreach ($found as $rec) {
        // The wider areas repeat the recordings of the nearer ones.
        if ($rec['kind'] !== $kind || isset($seen[$rec['id']])) {
          continue;
        }
        $rank = [
          in_array($rec['recordist'], $seen, true) ? 1 : 0,
          $rec['clean'] ? 0 : 1,
          in_array($rec['recordist'], array_column($picked, 'recordist'), true) ? 1 : 0,
          array_search($rec['area'], $areas, true),
          abs($rec['seconds'] - 20),
          (int)$rec['id'],
        ];
        if ($best === null || $rank < $best_rank) {
          $best = $rec;
          $best_rank = $rank;
        }
      }
      if ($best === null) {
        break;
      }
      $seen[$best['id']] = $best['recordist'];
      unset($best['clean'], $best['area']);
      $picked[] = $best;
    }
  }
  return $picked;
}

/** The message is a status for the dashboard: "bad_key" or "unavailable". */
class ReferenceError extends Exception {}

/** Asks xeno-canto. Errors are logged without the URL, which contains the key. */
function reference_fetch($query, $key) {
  $url = REFERENCE_API . '?' . http_build_query(["query" => $query, "per_page" => 100, "key" => $key], '', '&', PHP_QUERY_RFC3986);
  $curl = curl_init($url);
  curl_setopt_array($curl, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_USERAGENT => 'BirdNET-Pi',
    CURLOPT_HTTPHEADER => ['Accept: application/json'],
  ]);
  $body = curl_exec($curl);
  $status = curl_getinfo($curl, CURLINFO_HTTP_CODE);
  return reference_answer($status, $body);
}

function reference_answer($status, $body) {
  $answer = is_string($body) ? json_decode($body, true) : null;
  if ($status === 200 && is_array($answer) && isset($answer['recordings'])) {
    return $answer;
  }
  // Only an answer from the API itself says something about the key; a web page is a blocked request.
  $message = is_array($answer) ? (string)($answer['message'] ?? '') : '';
  $bad_key = is_array($answer) && ($status === 401 || $status === 403 || stripos($message, 'key') !== false);
  syslog(LOG_ERR, "xeno-canto search failed: HTTP $status" . ($bad_key ? ', API key not accepted' : ''));
  throw new ReferenceError($bad_key ? 'bad_key' : 'unavailable');
}
