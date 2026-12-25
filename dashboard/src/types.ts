export interface Detection {
  date: string;
  time: string;
  common_name: string;
  scientific_name: string;
  confidence: number;
  file_name: string;
  clip_url: string;
  spectrogram_url: string;
}

export interface Summary {
  date: string;
  today_count: number;
  hour_count: number;
  today_species: number;
  total_count: number;
  total_species: number;
  latest: Detection | null;
  site_name: string;
  min_confidence: number | null;
}

export interface SpeciesRow {
  common_name: string;
  scientific_name: string;
  count: number;
  max_confidence: number;
  first_time: string;
  last_time: string;
}

export interface Recording extends Detection {
  file_exists: boolean;
}

export interface SpeciesRecordings {
  scientific_name: string;
  common_name: string | null;
  total: number;
  first: string | null;
  last: string | null;
  max_confidence: number;
  date: string;
  recordings: Recording[];
}

/** A species' highest-confidence detection, for the achievements list. */
export interface FoundSpecies extends Recording {
  count: number;
  first_date: string;
  /** Whether BirdNET's location model expects the species here; null when that is unknown. */
  expected: boolean | null;
}

export interface MissingSpecies {
  common_name: string;
  scientific_name: string;
  /** Highest weekly occurrence probability during the year. */
  probability: number;
}

export interface Achievements {
  found: FoundSpecies[];
  /** Possible species not detected yet, most likely first; null when they could not be computed. */
  missing: MissingSpecies[] | null;
}

export interface SpeciesSummaryRow {
  common_name: string;
  scientific_name: string;
  count: number;
  days: number;
  first: string;
  last: string;
  /** Date the species was first detected at all, ignoring the `since` filter. */
  first_ever: string;
  max_confidence: number;
  avg_confidence: number;
}

export interface SpeciesSummary {
  since: string;
  first_date: string | null;
  last_date: string | null;
  days: number;
  total_count: number;
  species: SpeciesSummaryRow[];
}

/** Condition of the station; a reading that is unavailable is null. */
export interface Health {
  disk: {
    total_bytes: number;
    free_bytes: number;
    used_percent: number;
    /** Usage at which old recordings are deleted ("purge") or recording stops ("stop"). */
    threshold_percent: number;
    when_full: 'purge' | 'stop';
  } | null;
  temperature_c: number | null;
  /** null when the Pi has no Wi-Fi adapter. The percentage is only set when dBm is unknown. */
  wifi: { connected: boolean; signal_dbm: number | null; signal_percent: number | null } | null;
  recording: { age_seconds: number | null; source: 'recording' | 'detection' | null; length_seconds: number };
}

/** Nightly backup on the Pi and the PC's copy of it; times are Unix seconds. */
export interface BackupStatus {
  configured: boolean;
  last_backup: number | null;
  last_fetched: number | null;
  warning: 'not_created' | 'never_fetched' | 'not_fetched' | null;
}

/** When during the day a species is heard. Times are minutes after local midnight. */
export interface Rhythm {
  scientific_name: string;
  /** Days in the period with any detection of any species. */
  recorded_days: number;
  /** Months (YYYY-MM) in which the species was heard, newest first. */
  months: string[];
  total: number;
  days: number;
  hours: { count: number; days: number }[];
  /** Earliest and latest sunrise and sunset in the period; null without coordinates. */
  sun: { sunrise: [number, number]; sunset: [number, number] } | null;
  /** Median minutes from sunrise to the day's first detection (negative = before sunrise). */
  first_after_sunrise: number | null;
}

export interface CalendarRow {
  common_name: string;
  scientific_name: string;
  first: string;
  last: string;
  days: number;
  count: number;
  /** Per week: days the species was heard, and detections. */
  week_days: number[];
  week_counts: number[];
}

export interface Calendar {
  today: string;
  years: number[];
  year: number;
  /** ISO weeks; `recorded_days` is 0 when the station has no data from that week. */
  weeks: { week: number; start: string; recorded_days: number }[];
  species: CalendarRow[];
}

/** A recording from xeno-canto, played directly from there. */
export interface ReferenceRecording {
  id: string;
  kind: 'song' | 'call' | 'drumming';
  seconds: number;
  country: string;
  recordist: string;
  license_url: string | null;
  page_url: string;
  audio_url: string;
  /** Small image of the first 10 seconds. */
  spectrogram_url: string | null;
  /** Large image of the whole recording, 250 px per second. */
  full_spectrogram_url: string | null;
}

export interface ReferenceSounds {
  status: 'ok' | 'no_key' | 'bad_key' | 'unavailable';
  /** The species' name on xeno-canto, when it differs from BirdNET's. */
  xc_name: string | null;
  recordings: ReferenceRecording[];
}
