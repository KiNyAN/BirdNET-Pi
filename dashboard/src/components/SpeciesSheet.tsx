import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from '../api';
import { pct } from '../format';
import type { Strings } from '../i18n';
import type { Recording, SpeciesRecordings } from '../types';
import { BirdImage } from './BirdImage';

const PAGE = 30;
type Sort = 'newest' | 'confidence';

interface Props {
  api: Api;
  s: Strings;
  sci: string;
  commonName: string;
  day: string;
  minConfidence: number;
  showImages: boolean;
  onClose: () => void;
}

/** Full-screen (phone) / modal (tablet, TV) list of every recording of one species. */
export function SpeciesSheet({ api, s, sci, commonName, day, minConfidence, showImages, onClose }: Props) {
  const [scope, setScope] = useState<'all' | 'day'>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [meta, setMeta] = useState<Omit<SpeciesRecordings, 'recordings'> | null>(null);
  const [items, setItems] = useState<Recording[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [playAll, setPlayAll] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const request = useRef(0);

  const load = useCallback(
    async (offset: number) => {
      const id = ++request.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.recordings(sci, {
          date: scope === 'day' ? day : 'all',
          sort,
          limit: PAGE,
          offset,
          minConfidence,
        });
        if (id !== request.current) return; // a newer request replaced this one
        const { recordings, ...rest } = res;
        setMeta(rest);
        setItems((prev) => (offset === 0 ? recordings : [...prev, ...recordings]));
      } catch (e) {
        if (id === request.current) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [api, sci, scope, sort, day, minConfidence],
  );

  // Reload from the top when scope or sort changes.
  useEffect(() => {
    stop();
    setItems([]);
    load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const hasMore = meta !== null && items.length < meta.total;

  // Load the next page when the bottom of the list scrolls into view.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loading) return;
    const obs = new IntersectionObserver((entries) => entries[0].isIntersecting && load(items.length), { rootMargin: '300px' });
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, loading, items.length, load]);

  // Close on Escape and with the browser/phone back gesture; lock page scroll behind the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const onPop = () => onClose();
    window.history.pushState({ speciesSheet: sci }, '');
    window.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onPop);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
      document.body.style.overflow = overflow;
      audio.current?.pause();
    };
  }, [sci, onClose]);

  const close = () => {
    // Pop the history entry we pushed; the popstate handler then calls onClose.
    if (window.history.state?.speciesSheet === sci) window.history.back();
    else onClose();
  };

  function stop() {
    audio.current?.pause();
    setPlaying(null);
    setPlayAll(false);
  }

  const nextPlayable = (from: number) => {
    for (let i = from; i < items.length; i++) if (items[i].file_exists) return i;
    return null;
  };

  const play = (index: number, all: boolean) => {
    const rec = items[index];
    if (!rec) return;
    if (!audio.current) audio.current = new Audio();
    const a = audio.current;
    a.src = api.url(rec.clip_url);
    a.play().catch(() => setPlaying(null));
    setPlaying(index);
    setPlayAll(all);
  };

  // Advance to the next clip when "play all" is on.
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.onended = () => {
      if (playAll && playing !== null) {
        const next = nextPlayable(playing + 1);
        if (next !== null) return play(next, true);
        if (hasMore) load(items.length);
      }
      setPlaying(null);
      setPlayAll(false);
    };
  });

  const toggle = (index: number) => (playing === index ? stop() : play(index, false));

  const startPlayAll = () => {
    if (playAll) return stop();
    const first = nextPlayable(0);
    if (first !== null) play(first, true);
  };

  const fmt = (dt: string | null) => (dt ? dt.slice(0, 16) : '–');

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={commonName} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <BirdImage api={api} sci={sci} enabled={showImages} className="sheet-img" />
          <div className="sheet-title">
            <h2>{meta?.common_name ?? commonName}</h2>
            <div className="sci">{sci}</div>
            {meta && (
              <div className="sheet-stats muted small">
                {s.recordings}: <b>{meta.total}</b> · max {pct(meta.max_confidence)}
                <br />
                {s.firstSeen}: {fmt(meta.first)} · {s.lastSeen}: {fmt(meta.last)}
              </div>
            )}
          </div>
          <button className="sheet-close" onClick={close} aria-label={s.close} title={s.close}>
            ✕
          </button>
        </header>

        <div className="sheet-controls">
          <div className="segmented" role="group">
            <button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              {s.allDays}
            </button>
            <button className={scope === 'day' ? 'active' : ''} onClick={() => setScope('day')}>
              {s.thisDay(day)}
            </button>
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="sort">
            <option value="newest">{s.newest}</option>
            <option value="confidence">{s.bestConfidence}</option>
          </select>
          <button className="play-all" onClick={startPlayAll} disabled={!items.some((r) => r.file_exists)}>
            {playAll ? `■ ${s.stop}` : `▶ ${s.playAll}`}
          </button>
        </div>

        <div className="sheet-body">
          {error && <p className="banner">{error}</p>}
          {!loading && !error && items.length === 0 && <p className="muted">{s.noData}</p>}
          <ul className="rec-list">
            {items.map((r, i) => (
              <li key={`${r.date}-${r.time}-${r.file_name}`} className={playing === i ? 'playing' : ''}>
                <button className="clip" onClick={() => toggle(i)} disabled={!r.file_exists} aria-label={playing === i ? s.stop : s.play}>
                  {playing === i ? '■' : '▶'}
                </button>
                <div className="rec-main">
                  <div className="rec-when">
                    {r.date} <b>{r.time.slice(0, 5)}</b>
                  </div>
                  <div className="muted small">{r.file_exists ? `${pct(r.confidence)} ${s.confidence}` : `${pct(r.confidence)} · ${s.fileDeleted}`}</div>
                </div>
                {r.file_exists && (
                  <img
                    className="rec-spec"
                    src={api.url(r.spectrogram_url)}
                    alt=""
                    loading="lazy"
                    onClick={() => toggle(i)}
                    onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
                  />
                )}
              </li>
            ))}
          </ul>
          <div ref={sentinel} />
          {meta && items.length > 0 && <p className="muted small center">{s.shown(items.length, meta.total)}</p>}
          {hasMore && (
            <button className="load-more" onClick={() => load(items.length)} disabled={loading}>
              {loading ? s.loading : s.loadMore}
            </button>
          )}
          {loading && items.length === 0 && <p className="muted">{s.loading}</p>}
        </div>
      </div>
    </div>
  );
}
