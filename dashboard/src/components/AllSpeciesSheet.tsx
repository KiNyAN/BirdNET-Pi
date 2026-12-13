import { useEffect, useMemo, useState } from 'react';
import type { Api } from '../api';
import { localDateString, pct } from '../format';
import type { Strings } from '../i18n';
import type { SpeciesSummary, SpeciesSummaryRow } from '../types';
import { BirdImage } from './BirdImage';

type Period = 'all' | '30' | '7';
type Sort = 'count' | 'name' | 'last' | 'first' | 'days' | 'confidence';

interface Props {
  api: Api;
  s: Strings;
  lang: string;
  minConfidence: number;
  showImages: boolean;
  /** Bumped after a deletion so the totals are fetched again. */
  dataVersion: number;
  /** True while a species' recordings sheet is open on top of this one. */
  childOpen: boolean;
  onSelect: (row: SpeciesSummaryRow) => void;
  onClose: () => void;
}

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - (n - 1));
  return localDateString(d);
};

const sorters: Record<Sort, (a: SpeciesSummaryRow, b: SpeciesSummaryRow) => number> = {
  count: (a, b) => b.count - a.count,
  name: () => 0, // locale compare, see below
  last: (a, b) => b.last.localeCompare(a.last),
  first: (a, b) => b.first_ever.localeCompare(a.first_ever) || b.first.localeCompare(a.first),
  days: (a, b) => b.days - a.days || b.count - a.count,
  confidence: (a, b) => b.max_confidence - a.max_confidence,
};

function toCsv(rows: SpeciesSummaryRow[]): string {
  const head = ['common_name', 'scientific_name', 'count', 'days', 'first', 'last', 'max_confidence', 'avg_confidence'];
  const esc = (v: string | number) => (typeof v === 'string' && /[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v));
  const lines = rows.map((r) => [r.common_name, r.scientific_name, r.count, r.days, r.first, r.last, r.max_confidence, r.avg_confidence].map(esc).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}

/** Overview of every species still in the database: totals, first/last heard, confidence. */
export function AllSpeciesSheet({ api, s, lang, minConfidence, showImages, dataVersion, childOpen, onSelect, onClose }: Props) {
  const [period, setPeriod] = useState<Period>('all');
  const [sort, setSort] = useState<Sort>('count');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SpeciesSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .allSpecies(period === 'all' ? undefined : daysAgo(Number(period)), minConfidence)
      .then((res) => !cancelled && setData(res))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [api, period, minConfidence, dataVersion]);

  // Close with Escape and the back gesture. A species sheet opened from here pushes its own
  // history entry; going back from it lands on ours again, so only close when ours is gone.
  useEffect(() => {
    const onPop = () => {
      const state = window.history.state;
      if (state?.allSpecies !== true && !state?.speciesSheet) onClose();
    };
    if (window.history.state?.allSpecies !== true) window.history.pushState({ allSpecies: true }, '');
    window.addEventListener('popstate', onPop);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('popstate', onPop);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const close = () => {
    if (window.history.state?.allSpecies === true) window.history.back();
    else onClose();
  };

  useEffect(() => {
    if (childOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const collator = useMemo(() => new Intl.Collator(lang === 'da' ? 'da' : 'en', { sensitivity: 'base' }), [lang]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (data?.species ?? []).filter(
      (r) => !q || r.common_name.toLowerCase().includes(q) || r.scientific_name.toLowerCase().includes(q),
    );
    const byName = (a: SpeciesSummaryRow, b: SpeciesSummaryRow) => collator.compare(a.common_name, b.common_name);
    return list.sort((a, b) => (sort === 'name' ? byName(a, b) : sorters[sort](a, b) || byName(a, b)));
  }, [data, query, sort, collator]);

  const max = Math.max(1, ...(data?.species ?? []).map((r) => r.count));
  const newSince = daysAgo(7);

  const downloadCsv = () => {
    const blob = new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `birdnet-arter-${localDateString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const when = (dt: string) => `${dt.slice(0, 10)} ${dt.slice(11, 16)}`;

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet all-species" role="dialog" aria-modal="true" aria-label={s.allSpeciesTitle} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div className="sheet-title">
            <h2>{s.allSpeciesTitle}</h2>
            {data && (
              <div className="sheet-stats muted small">
                {s.allSpeciesSummary(data.species.length, data.total_count, data.days)}
                {data.first_date && data.last_date && (
                  <>
                    <br />
                    {s.period(data.first_date, data.last_date)}
                  </>
                )}
              </div>
            )}
          </div>
          <button className="sheet-close" onClick={close} aria-label={s.close} title={s.close}>
            ✕
          </button>
        </header>

        <div className="sheet-controls">
          <div className="segmented" role="group">
            {(['all', '30', '7'] as Period[]).map((p) => (
              <button key={p} className={period === p ? 'active' : ''} onClick={() => setPeriod(p)}>
                {p === 'all' ? s.periodAll : p === '30' ? s.period30 : s.period7}
              </button>
            ))}
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="sort">
            <option value="count">{s.sortCount}</option>
            <option value="name">{s.sortName}</option>
            <option value="last">{s.sortLast}</option>
            <option value="first">{s.sortFirst}</option>
            <option value="days">{s.sortDays}</option>
            <option value="confidence">{s.sortConfidence}</option>
          </select>
          <input className="species-search" type="search" value={query} placeholder={s.search} aria-label={s.search} onChange={(e) => setQuery(e.target.value)} />
          <button className="csv" onClick={downloadCsv} disabled={!rows.length} title={s.downloadCsv} aria-label={s.downloadCsv}>
            ⤓ <span className="label">{s.downloadCsv}</span>
          </button>
        </div>

        <div className="sheet-body">
          {error && <p className="banner">{error}</p>}
          {loading && !data && <p className="muted">{s.loading}</p>}
          {data && !data.species.length && <p className="muted">{s.noData}</p>}
          {data && data.species.length > 0 && !rows.length && <p className="muted">{s.noMatch}</p>}
          <ul className="summary-list">
            {rows.map((r) => (
              <li key={r.scientific_name}>
                <button className="species-row" onClick={() => onSelect(r)} aria-label={s.openSpecies(r.common_name)}>
                  <BirdImage api={api} sci={r.scientific_name} enabled={showImages} className="thumb" />
                  <div className="species-main">
                    <div className="row-top">
                      <span className="name">
                        {r.common_name}
                        {r.first_ever >= newSince && (
                          <span className="badge" title={s.newSpeciesHint}>
                            {s.newSpecies}
                          </span>
                        )}
                      </span>
                      <span className="count">{r.count}</span>
                    </div>
                    <div className="meter">
                      <div style={{ width: `${(r.count / max) * 100}%` }} />
                    </div>
                    <div className="muted small summary-meta">
                      <span>{s.days(r.days)}</span>
                      <span>
                        {s.firstSeen}: {when(r.first)}
                      </span>
                      <span>
                        {s.lastSeen}: {when(r.last)}
                      </span>
                      <span>
                        max {pct(r.max_confidence)} · {s.avg} {pct(r.avg_confidence)}
                      </span>
                    </div>
                  </div>
                  <span className="chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
