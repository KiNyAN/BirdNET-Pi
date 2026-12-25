<?php

/**
 * Daily and yearly patterns for the dashboard (/api/v1/rhythm and /api/v1/calendar), computed
 * on demand from the detections. The database does not log when the station was recording, so a
 * day without a single detection of any species counts as a day without data, not as silence.
 */

/** Minutes after local midnight. */
function pattern_minutes($timestamp) {
  return (int)date('G', $timestamp) * 60 + (int)date('i', $timestamp);
}

/** Sunrise and sunset on a date in minutes after local midnight, or null (no coordinates, polar day or night). */
function pattern_sun($date, $lat, $lon) {
  if (!is_numeric($lat) || !is_numeric($lon) || ((float)$lat == 0 && (float)$lon == 0)) {
    return null;
  }
  $sun = date_sun_info(strtotime("$date 12:00:00"), (float)$lat, (float)$lon);
  if (!is_int($sun['sunrise']) || !is_int($sun['sunset'])) {
    return null;
  }
  return ["rise" => pattern_minutes($sun['sunrise']), "set" => pattern_minutes($sun['sunset'])];
}

function pattern_median($values) {
  sort($values);
  $n = count($values);
  return (int)round(($values[intdiv($n - 1, 2)] + $values[intdiv($n, 2)]) / 2);
}

/**
 * When during the day a species is heard.
 * $rows: one per date and hour with Date, Hour, Count and First (HH:MM:SS), ordered by date and hour.
 */
function build_rhythm($rows, $lat, $lon) {
  $hours = array_fill(0, 24, ["count" => 0, "days" => 0]);
  $suns = [];
  $first_offsets = [];
  $total = 0;
  $daylight = 0;
  $sun_total = 0;
  foreach ($rows as $row) {
    $date = $row['Date'];
    $hour = (int)$row['Hour'];
    if ($hour < 0 || $hour > 23) {
      continue;
    }
    $count = (int)$row['Count'];
    $hours[$hour]['count'] += $count;
    $hours[$hour]['days']++;
    $total += $count;
    if (!array_key_exists($date, $suns)) {
      $suns[$date] = pattern_sun($date, $lat, $lon);
    }
    $sun = $suns[$date];
    if ($sun === null) {
      continue;
    }
    $sun_total += $count;
    $middle = $hour * 60 + 30;
    if ($middle >= $sun['rise'] && $middle <= $sun['set']) {
      $daylight += $count;
    }
    // The day's first detection, from the third hour before sunrise so a call at midnight is not "early".
    $minute = $hour * 60 + (int)substr($row['First'], 3, 2);
    if (!isset($first_offsets[$date]) && $hour >= intdiv($sun['rise'], 60) - 3) {
      $first_offsets[$date] = $minute - $sun['rise'];
    }
  }
  $known = array_filter($suns);
  $rises = array_column($known, 'rise');
  $sets = array_column($known, 'set');
  $is_diurnal = $sun_total > 0 && $daylight >= $sun_total / 2;
  return [
    "total" => $total,
    "days" => count($suns),
    "hours" => $hours,
    // Earliest and latest sunrise and sunset on the days the species was heard.
    "sun" => count($known) === 0 ? null : [
      "sunrise" => [min($rises), max($rises)],
      "sunset" => [min($sets), max($sets)],
    ],
    // Median minutes from sunrise to the day's first detection; meaningless for night birds and few days.
    "first_after_sunrise" => $is_diurnal && count($first_offsets) >= 3 ? pattern_median($first_offsets) : null,
  ];
}

/** Monday of the first ISO week and Sunday of the last one, and the number of weeks. */
function calendar_range($year) {
  $weeks = (int)date('W', strtotime("$year-12-28"));
  $first = new DateTime();
  $first->setISODate($year, 1);
  $last = new DateTime();
  $last->setISODate($year, $weeks, 7);
  return [$first->format('Y-m-d'), $last->format('Y-m-d'), $weeks];
}

/** ISO years that hold at least one of the dates, oldest first. */
function calendar_years($dates) {
  $years = [];
  foreach ($dates as $date) {
    $years[(int)date('o', strtotime($date))] = true;
  }
  ksort($years);
  return array_keys($years);
}

/**
 * Activity per species and ISO week.
 * $dates: the dates in the year with any detection at all. $rows: one per species and date with
 * Sci_Name, Com_Name, Date and Count, ordered by date.
 */
function build_calendar($year, $dates, $rows) {
  list($first, , $week_count) = calendar_range($year);
  $weeks = [];
  for ($i = 0; $i < $week_count; $i++) {
    $weeks[] = ["week" => $i + 1, "start" => date('Y-m-d', strtotime("$first +" . (7 * $i) . ' days')), "recorded_days" => 0];
  }
  foreach ($dates as $date) {
    $weeks[(int)date('W', strtotime($date)) - 1]['recorded_days']++;
  }
  $species = [];
  $week_of = [];
  foreach ($rows as $row) {
    $sci_name = $row['Sci_Name'];
    $date = $row['Date'];
    $week = $week_of[$date] ?? ($week_of[$date] = (int)date('W', strtotime($date)) - 1);
    if (!isset($species[$sci_name])) {
      $species[$sci_name] = [
        "scientific_name" => $sci_name,
        "first" => $date,
        "days" => 0,
        "count" => 0,
        "week_days" => array_fill(0, $week_count, 0),
        "week_counts" => array_fill(0, $week_count, 0),
      ];
    }
    $entry = &$species[$sci_name];
    $entry['common_name'] = $row['Com_Name'];
    $entry['last'] = $date;
    $entry['days']++;
    $entry['count'] += (int)$row['Count'];
    $entry['week_days'][$week]++;
    $entry['week_counts'][$week] += (int)$row['Count'];
    unset($entry);
  }
  return ["year" => $year, "weeks" => $weeks, "species" => array_values($species)];
}
