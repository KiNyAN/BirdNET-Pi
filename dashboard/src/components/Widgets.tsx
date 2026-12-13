import { useEffect, useState } from 'react';
import type { Api } from '../api';
import { pct, timeAgo } from '../format';
import type { Strings } from '../i18n';
import type { Detection, SpeciesRow, Summary } from '../types';
import { BirdImage } from './BirdImage';
import { ClipButton } from './ClipButton';

interface Common {
  api: Api;
  s: Strings;
}

export function Panel({ title, className, children }: { title: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function LatestWidget({ api, s, detection, now, showImages }: Common & { detection: Detection | null; now: Date; showImages: boolean }) {
  return (
    <Panel title={s.latest} className="latest">
      {detection ? (
        <div className="hero">
          <BirdImage api={api} sci={detection.scientific_name} enabled={showImages} className="hero-img" />
          <div className="hero-text">
            <div className="hero-name">{detection.common_name}</div>
            <div className="sci">{detection.scientific_name}</div>
            <div className="hero-meta">
              {timeAgo(detection.date, detection.time, now, s)} · {pct(detection.confidence)} {s.confidence}
            </div>
            <ClipButton src={api.url(detection.clip_url)} playLabel={s.play} stopLabel={s.stop} />
          </div>
        </div>
      ) : (
        <p className="muted">{s.noData}</p>
      )}
    </Panel>
  );
}

export function StatsWidget({ s, summary, isToday, dayCount, daySpecies, onAllSpecies }: { s: Strings; summary: Summary | null; isToday: boolean; dayCount: number | null; daySpecies: number | null; onAllSpecies?: () => void }) {
  const tiles: [string, number | null | undefined][] = isToday
    ? [
        [s.detectionsToday, summary?.today_count],
        [s.speciesToday, summary?.today_species],
        [s.lastHour, summary?.hour_count],
        [s.speciesAllTime, summary?.total_species],
      ]
    : [
        [s.detectionsDay, dayCount],
        [s.speciesDay, daySpecies],
        [s.speciesAllTime, summary?.total_species],
      ];
  return (
    <Panel title={s.stats} className="stats">
      <div className="tiles">
        {tiles.map(([label, value]) =>
          label === s.speciesAllTime && onAllSpecies ? (
            <button className="tile tile-link" key={label} onClick={onAllSpecies} aria-label={s.allSpeciesTitle} title={s.allSpeciesTitle}>
              <div className="tile-value">{value ?? '–'}</div>
              <div className="tile-label">{label} ›</div>
            </button>
          ) : (
            <div className="tile" key={label}>
              <div className="tile-value">{value ?? '–'}</div>
              <div className="tile-label">{label}</div>
            </div>
          ),
        )}
      </div>
    </Panel>
  );
}

export function HourlyWidget({ s, hours, highlightHour }: { s: Strings; hours: number[] | null; highlightHour: number | null }) {
  const data = hours ?? Array(24).fill(0);
  const max = Math.max(1, ...data);
  return (
    <Panel title={s.hourly} className="hourly">
      <svg viewBox="0 0 240 110" className="bars" role="img" aria-label={s.hourly}>
        {data.map((v, h) => {
          const height = (v / max) * 90;
          return (
            <g key={h}>
              <rect x={h * 10 + 1} y={92 - height} width={8} height={Math.max(height, v ? 1 : 0)} rx={1.5} className={h === highlightHour ? 'bar now' : 'bar'}>
                <title>{`${String(h).padStart(2, '0')}:00 – ${v}`}</title>
              </rect>
              {h % 3 === 0 && (
                <text x={h * 10 + 5} y={105} textAnchor="middle" className="axis">
                  {String(h).padStart(2, '0')}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

export function SpeciesWidget({ api, s, species, showImages, onSelect }: Common & { species: SpeciesRow[] | null; showImages: boolean; onSelect: (row: SpeciesRow) => void }) {
  const max = Math.max(1, ...(species ?? []).map((r) => r.count));
  return (
    <Panel title={`${s.species}${species ? ` (${species.length})` : ''}`} className="species">
      {!species?.length ? (
        <p className="muted">{s.noData}</p>
      ) : (
        <ul className="species-list">
          {species.map((r) => (
            <li key={r.scientific_name}>
              <button className="species-row" onClick={() => onSelect(r)} aria-label={s.openSpecies(r.common_name)}>
              <BirdImage api={api} sci={r.scientific_name} enabled={showImages} className="thumb" />
              <div className="species-main">
                <div className="row-top">
                  <span className="name">{r.common_name}</span>
                  <span className="count">{r.count}</span>
                </div>
                <div className="meter">
                  <div style={{ width: `${(r.count / max) * 100}%` }} />
                </div>
                <div className="muted small">
                  {r.first_time.slice(0, 5)}–{r.last_time.slice(0, 5)} · max {pct(r.max_confidence)}
                </div>
              </div>
              <span className="chevron" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function RecentWidget({ api, s, detections, now }: Common & { detections: Detection[] | null; now: Date }) {
  return (
    <Panel title={s.recent} className="recent">
      {!detections?.length ? (
        <p className="muted">{s.noData}</p>
      ) : (
        <ul className="recent-list">
          {detections.map((d) => (
            <li key={`${d.date}-${d.time}-${d.file_name}`}>
              <ClipButton src={api.url(d.clip_url)} playLabel={s.play} stopLabel={s.stop} />
              <span className="name">{d.common_name}</span>
              <span className="recent-meta">
                <span className="muted conf">{pct(d.confidence)}</span>
                <span className="muted when">{timeAgo(d.date, d.time, now, s)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function SpectrogramWidget({ api, s, refreshSeconds }: Common & { refreshSeconds: number }) {
  const [stamp, setStamp] = useState(Date.now());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setStamp(Date.now()), Math.min(refreshSeconds, 10) * 1000);
    return () => window.clearInterval(id);
  }, [refreshSeconds]);
  return (
    <Panel title={s.spectrogram} className="spectrogram">
      <img
        src={api.url(`/spectrogram.png?nocache=${stamp}`)}
        alt={s.spectrogram}
        style={failed ? { display: 'none' } : undefined}
        onLoad={() => setFailed(false)}
        onError={() => setFailed(true)}
      />
      {failed && <p className="muted">{s.noSpectrogram}</p>}
    </Panel>
  );
}

export function AudioWidget({ api, s }: Common) {
  const [on, setOn] = useState(false);
  return (
    <Panel title={s.audio} className="audio">
      <button className="big-button" onClick={() => setOn(!on)}>
        {on ? `■ ${s.stop}` : `🔊 ${s.listen}`}
      </button>
      {on && <audio src={api.url('/stream')} autoPlay controls />}
    </Panel>
  );
}
