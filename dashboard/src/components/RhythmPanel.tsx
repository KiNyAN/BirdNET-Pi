import { useEffect, useState } from 'react';
import type { Api } from '../api';
import { localDateString, monthName } from '../format';
import type { Lang, Strings } from '../i18n';
import type { Rhythm } from '../types';

/** "all", "30" (days) or a month as YYYY-MM. */
type Period = string;

function range(period: Period): { from?: string; to?: string } {
  if (period === 'all') return {};
  if (period === '30') {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return { from: localDateString(d) };
  }
  return { from: `${period}-01`, to: localDateString(new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)) };
}

const two = (n: number) => String(n).padStart(2, '0');
const clock = (minutes: number) => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
const clockRange = ([from, to]: [number, number]) => (from === to ? clock(from) : `${clock(from)}–${clock(to)}`);
const position = (minutes: number) => `${(minutes / 1440) * 100}%`;

/** When during the day the species is heard, on a background showing daylight. */
export function RhythmPanel({ api, s, lang, sci, minConfidence }: { api: Api; s: Strings; lang: Lang; sci: string; minConfidence: number }) {
  const [period, setPeriod] = useState<Period>('all');
  const [data, setData] = useState<Rhythm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hour, setHour] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHour(null);
    api
      .rhythm(sci, range(period), minConfidence)
      .then((res) => !cancelled && setData(res))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [api, sci, period, minConfidence]);

  if (error) return <p className="banner">{error}</p>;
  if (!data) return <p className="muted">{s.loading}</p>;

  const max = Math.max(1, ...data.hours.map((h) => h.count));
  const peak = data.hours.findIndex((h) => h.count === max);
  const { sun } = data;
  const describe = (h: number) => s.rhythmHour(two(h), two((h + 1) % 24), data.hours[h].count, data.hours[h].days);

  return (
    <div className="rhythm" aria-busy={loading}>
      <div className="rhythm-controls">
        <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label={s.rhythmPeriod}>
          <option value="all">{s.periodAll}</option>
          <option value="30">{s.rhythmLast30}</option>
          {data.months.map((m) => (
            <option key={m} value={m}>
              {monthName(m, lang)}
            </option>
          ))}
        </select>
        <span className="muted small">{s.heardOnDays(data.days, data.recorded_days)}</span>
      </div>

      {data.total === 0 ? (
        <p className="muted">{s.noDataPeriod}</p>
      ) : (
        <>
          <div className="rhythm-readout" aria-live="polite">
            {hour === null ? <span className="muted">{s.rhythmHint}</span> : <b>{describe(hour)}</b>}
          </div>
          <div className="rhythm-plot" onPointerLeave={(e) => e.pointerType === 'mouse' && setHour(null)}>
            {sun && (
              <>
                {/* Lightly tinted where the sun was up on some of the days, fully where it always was. */}
                <div className="daylight" style={{ left: position(sun.sunrise[0]), right: position(1440 - sun.sunset[1]) }} />
                <div className="daylight" style={{ left: position(sun.sunrise[1]), right: position(1440 - sun.sunset[0]) }} />
              </>
            )}
            {data.hours.map((h, i) => (
              <button
                key={i}
                className={i === hour ? 'active' : ''}
                onPointerEnter={() => setHour(i)}
                onFocus={() => setHour(i)}
                onClick={() => setHour(i)}
                aria-label={describe(i)}
              >
                <span style={{ height: `${(h.count / max) * 100}%`, minHeight: h.count ? 3 : 0 }} />
              </button>
            ))}
          </div>
          <div className="rhythm-axis muted" aria-hidden="true">
            {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => (
              <span key={h} style={{ left: position(h * 60) }}>
                {two(h)}
              </span>
            ))}
          </div>
          <dl className="fact-grid">
            <div>
              <dt>{s.rhythmPeak}</dt>
              <dd>{s.hourRange(two(peak), two((peak + 1) % 24))}</dd>
            </div>
            {data.first_after_sunrise !== null && (
              <div title={s.rhythmFirstHint}>
                <dt>{s.rhythmFirst}</dt>
                <dd>{s.fromSunrise(data.first_after_sunrise)}</dd>
              </div>
            )}
            {sun && (
              <>
                <div>
                  <dt>{s.sunrise}</dt>
                  <dd>{clockRange(sun.sunrise)}</dd>
                </div>
                <div>
                  <dt>{s.sunset}</dt>
                  <dd>{clockRange(sun.sunset)}</dd>
                </div>
              </>
            )}
          </dl>
          {sun && (
            <p className="muted small">
              <span className="daylight-key" /> {s.daylightKey}
            </p>
          )}
        </>
      )}
    </div>
  );
}
