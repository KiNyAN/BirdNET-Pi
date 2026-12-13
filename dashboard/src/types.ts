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
