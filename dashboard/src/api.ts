import type { Achievements, BackupStatus, Calendar, Detection, Health, ReferenceSounds, Rhythm, SpeciesRecordings, SpeciesRow, SpeciesSummary, Summary } from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class Api {
  constructor(private base: string) {}

  url(path: string): string {
    return `${this.base.replace(/\/$/, '')}${path}`;
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') query.set(key, String(value));
    }
    const qs = query.toString();
    const res = await fetch(this.url(path) + (qs ? `?${qs}` : ''), { cache: 'no-store' });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  summary() {
    return this.get<Summary>('/api/v1/summary');
  }

  detections(date: string, limit: number, minConfidence: number) {
    return this.get<{ date: string; detections: Detection[] }>('/api/v1/detections', {
      date,
      limit,
      min_confidence: minConfidence,
    });
  }

  species(date: string, minConfidence: number) {
    return this.get<{ date: string; species: SpeciesRow[] }>('/api/v1/species', { date, min_confidence: minConfidence });
  }

  /** Every species in the database with totals; `since` (YYYY-MM-DD) limits it to recent days. */
  allSpecies(since: string | undefined, minConfidence: number) {
    return this.get<SpeciesSummary>('/api/v1/species/all', { since, min_confidence: minConfidence });
  }

  /** Best detection of every species, and the possible species still missing. */
  achievements() {
    return this.get<Achievements>('/api/v1/achievements');
  }

  /** Disk space, temperature, Wi-Fi signal and age of the last recording. */
  health() {
    return this.get<Health>('/api/v1/health');
  }

  /** Backup status; fails on a station without the backup feature. */
  backup() {
    return this.get<BackupStatus>('/api/v1/backup');
  }

  /** Detections of a species per hour of the day, with sunrise and sunset. Dates are inclusive. */
  rhythm(species: string, period: { from?: string; to?: string }, minConfidence: number) {
    return this.get<Rhythm>('/api/v1/rhythm', { species, ...period, min_confidence: minConfidence });
  }

  /** Activity per species and ISO week; without a year, the current one. */
  calendar(year: number | undefined, minConfidence: number) {
    return this.get<Calendar>('/api/v1/calendar', { year, min_confidence: minConfidence });
  }

  /** Recordings of a species by others, from xeno-canto; the Pi makes the search with its API key. */
  reference(species: string) {
    return this.get<ReferenceSounds>('/api/v1/reference', { species });
  }

  hourly(date: string, minConfidence: number) {
    return this.get<{ date: string; hours: number[] }>('/api/v1/hourly', { date, min_confidence: minConfidence });
  }

  recordings(species: string, opts: { date?: string; sort: 'newest' | 'confidence'; limit: number; offset: number; minConfidence: number }) {
    return this.get<SpeciesRecordings>('/api/v1/recordings', {
      species,
      date: opts.date ?? 'all',
      sort: opts.sort,
      limit: opts.limit,
      offset: opts.offset,
      min_confidence: opts.minConfidence,
    });
  }

  /** Deletes a recording (DB row, clip and spectrogram). Throws ApiError with the HTTP status on failure. */
  async deleteRecording(date: string, fileName: string): Promise<void> {
    const res = await fetch(this.url('/api/v1/recordings/delete'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, file_name: fileName }),
      credentials: 'same-origin',
    });
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        message = (await res.json()).message ?? message;
      } catch {
        // keep the status text
      }
      throw new ApiError(res.status, message);
    }
  }

  async imageUrl(scientificName: string): Promise<string | null> {
    try {
      const res = await this.get<{ data: { image_url?: string } }>(`/api/v1/image/${encodeURIComponent(scientificName)}`);
      return res.data.image_url ?? null;
    } catch {
      return null;
    }
  }
}
