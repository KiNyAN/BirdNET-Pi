import { useEffect, useMemo, useState } from 'react';
import type { Api } from '../api';
import { pctPrecise } from '../format';
import { useOverlayClose, useSeen } from '../hooks';
import type { Strings } from '../i18n';
import type { Achievements, FoundSpecies, MissingSpecies } from '../types';
import { BirdImage } from './BirdImage';
import { ClipButton } from './ClipButton';

type Filter = 'all' | 'found' | 'missing';
type Sort = 'record' | 'name' | 'first' | 'count';
type Species = FoundSpecies | MissingSpecies;

interface Props {
  api: Api;
  s: Strings;
  lang: string;
  showImages: boolean;
  /** Bumped after a deletion so the records are fetched again. */
  dataVersion: number;
  /** True while a species sheet is open on top of this one. */
  childOpen: boolean;
  onSelect: (species: Species, found: boolean) => void;
  onClose: () => void;
}

const sorters: Record<Sort, (a: FoundSpecies, b: FoundSpecies) => number> = {
  record: (a, b) => b.confidence - a.confidence,
  name: () => 0, // locale compare, see below
  first: (a, b) => b.first_date.localeCompare(a.first_date),
  count: (a, b) => b.count - a.count,
};

/** Bird image fetched only once the row is on screen: this list can hold hundreds of species. */
function LazyBirdImage({ api, sci, enabled }: { api: Api; sci: string; enabled: boolean }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  if (!enabled) return null;
  return seen ? (
    <BirdImage api={api} sci={sci} enabled className="thumb" />
  ) : (
    <div ref={ref} className="thumb placeholder" aria-hidden="true">
      🐦
    </div>
  );
}

/** Species found so far with their best detection, and the possible species still missing. */
export function AchievementsSheet({ api, s, lang, showImages, dataVersion, childOpen, onSelect, onClose }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('record');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<Achievements | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = useOverlayClose('achievements', childOpen, onClose);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .achievements()
      .then((res) => !cancelled && setData(res))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [api, dataVersion]);

  const { found, missing } = useMemo(() => {
    const collator = new Intl.Collator(lang, { sensitivity: 'base' });
    const byName = (a: Species, b: Species) => collator.compare(a.common_name, b.common_name);
    const q = query.trim().toLowerCase();
    const matches = (r: Species) => !q || r.common_name.toLowerCase().includes(q) || r.scientific_name.toLowerCase().includes(q);
    const missingRows = (data?.missing ?? []).filter(matches);
    return {
      found: (data?.found ?? []).filter(matches).sort((a, b) => sorters[sort](a, b) || byName(a, b)),
      missing: sort === 'name' ? missingRows.sort(byName) : missingRows, // the API sends the most likely first
    };
  }, [data, query, sort, lang]);

  const foundTotal = data?.found.length ?? 0;
  const total = data?.missing ? foundTotal + data.missing.length : null;
  const showFound = filter !== 'missing';
  const showMissing = filter !== 'found';
  const nothingShown = (!showFound || !found.length) && (!showMissing || !missing.length);

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet all-species" role="dialog" aria-modal="true" aria-label={s.achievementsTitle} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div className="sheet-title">
            <h2>🏆 {s.achievementsTitle}</h2>
          </div>
          <button className="sheet-close" onClick={close} aria-label={s.close} title={s.close}>
            ✕
          </button>
        </header>

        {data && (
          <div className="progress">
            <div className="progress-label">
              <span>{total === null ? s.speciesFoundOnly(foundTotal) : s.speciesFound(foundTotal, total)}</span>
              {total ? <span>{Math.floor((foundTotal / total) * 100)}%</span> : null}
            </div>
            {total ? (
              <div className="meter" role="progressbar" aria-label={s.speciesFound(foundTotal, total)} aria-valuemin={0} aria-valuemax={total} aria-valuenow={foundTotal}>
                <div style={{ width: `${(foundTotal / total) * 100}%` }} />
              </div>
            ) : null}
          </div>
        )}

        <div className="sheet-controls">
          <div className="segmented" role="group">
            {(['all', 'found', 'missing'] as Filter[]).map((f) => (
              <button key={f} className={filter === f ? 'active' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? s.filterAll : f === 'found' ? s.filterFound : s.filterMissing}
              </button>
            ))}
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="sort">
            <option value="record">{s.sortRecord}</option>
            <option value="name">{s.sortName}</option>
            <option value="first">{s.sortFirst}</option>
            <option value="count">{s.sortCount}</option>
          </select>
          <input className="species-search" type="search" value={query} placeholder={s.search} aria-label={s.search} onChange={(e) => setQuery(e.target.value)} />
        </div>

        <div className="sheet-body">
          {error && <p className="banner">{error}</p>}
          {!data && !error && <p className="muted">{s.achievementsLoading}</p>}
          {data && query.trim() && nothingShown && <p className="muted">{s.noMatch}</p>}
          {data && showFound && !foundTotal && <p className="muted">{s.noData}</p>}

          {showFound && (
            <ul className="summary-list">
              {found.map((r) => (
                <li key={r.scientific_name} className="achievement">
                  <button className="species-row" onClick={() => onSelect(r, true)} aria-label={s.openSpecies(r.common_name)}>
                    <LazyBirdImage api={api} sci={r.scientific_name} enabled={showImages} />
                    <div className="species-main">
                      <div className="row-top">
                        <span className="name">
                          {r.common_name}
                          {r.expected === false && (
                            <span className="badge" title={s.unexpectedHint}>
                              {s.unexpected}
                            </span>
                          )}
                        </span>
                        <span className="count record">{pctPrecise(r.confidence, lang)}</span>
                      </div>
                      <div className="muted small summary-meta">
                        <span>
                          {r.date} {r.time.slice(0, 5)}
                        </span>
                        <span>{s.times(r.count)}</span>
                        {!r.file_exists && <span>{s.fileDeleted}</span>}
                      </div>
                    </div>
                  </button>
                  {r.file_exists && <ClipButton key={r.clip_url} src={api.url(r.clip_url)} playLabel={s.playRecord(r.common_name)} stopLabel={s.stop} />}
                </li>
              ))}
            </ul>
          )}

          {data && showMissing && (missing.length > 0 || !query.trim()) && (
            <section>
              <div className="missing-head">
                <h3>
                  {s.notFoundYet}
                  {data.missing && ` (${missing.length})`}
                </h3>
                <p className="muted small">{data.missing === null ? s.possibleUnavailable : data.missing.length ? s.notFoundHint : s.allFound}</p>
              </div>
              <ul className="missing-list">
                {missing.map((r) => (
                  <li key={r.scientific_name}>
                    <button className="species-row" onClick={() => onSelect(r, false)}>
                      <LazyBirdImage api={api} sci={r.scientific_name} enabled={showImages} />
                      <div className="species-main">
                        <div className="name">{r.common_name}</div>
                        <div className="sci small">{r.scientific_name}</div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
