import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, type Api } from '../api';
import { pct } from '../format';
import type { Lang, Strings } from '../i18n';
import type { Recording, SpeciesRecordings } from '../types';
import { BirdImage } from './BirdImage';
import { ConfirmDialog } from './ConfirmDialog';
import { ReferencePanel } from './ReferencePanel';
import { RhythmPanel } from './RhythmPanel';
import { SpeciesFacts, SpeciesInfoPanel, useSpeciesInfo } from './SpeciesInfo';

const PAGE = 30;
type Sort = 'newest' | 'confidence';
export type SpeciesTab = 'recordings' | 'rhythm' | 'info';

interface Props {
  api: Api;
  s: Strings;
  sci: string;
  commonName: string;
  day: string;
  minConfidence: number;
  showImages: boolean;
  lang: Lang;
  /** Show the "About the species" tab with facts from Wikipedia/Wikidata. */
  showInfo: boolean;
  /** Tab to open on; "info" only applies when `showInfo` is on. */
  initialTab?: SpeciesTab;
  onClose: () => void;
  onDeleted?: () => void;
}

/** Full-screen (phone) / modal (tablet, TV) list of every recording of one species. */
export function SpeciesSheet({ api, s, sci, commonName, day, minConfidence, showImages, lang, showInfo, initialTab = 'recordings', onClose, onDeleted }: Props) {
  const [tab, setTab] = useState<SpeciesTab>(initialTab === 'info' && !showInfo ? 'recordings' : initialTab);
  const info = useSpeciesInfo(sci, lang, showInfo);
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
  const [toDelete, setToDelete] = useState<Recording | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
  }, [hasMore, loading, items.length, load, tab]);

  // Close on Escape and with the browser/phone back gesture; lock page scroll behind the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.confirm') && close();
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

  const askDelete = (rec: Recording) => {
    setDeleteError(null);
    setToDelete(rec);
  };
  const cancelDelete = useCallback(() => setToDelete(null), []);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteRecording(toDelete.date, toDelete.file_name);
      const key = (r: Recording) => `${r.date}/${r.file_name}`;
      const index = items.findIndex((r) => key(r) === key(toDelete));
      if (index === playing) stop();
      else if (playing !== null && index < playing) setPlaying(playing - 1);
      setItems((prev) => prev.filter((r) => key(r) !== key(toDelete)));
      setMeta((m) => (m ? { ...m, total: Math.max(0, m.total - 1) } : m));
      setToDelete(null);
      setNotice(s.deleted);
      window.setTimeout(() => setNotice(null), 2500);
      onDeleted?.();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setDeleteError(s.deleteAuth);
      else setDeleteError(s.deleteFailed(e instanceof Error ? e.message : String(e)));
    } finally {
      setDeleting(false);
    }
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
            {showInfo && <SpeciesFacts info={info.info} s={s} lang={lang} onClick={() => setTab('info')} />}
            {meta && meta.first && (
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

        <div className="sheet-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'recordings'} className={tab === 'recordings' ? 'active' : ''} onClick={() => setTab('recordings')}>
            {s.recordings}
            {meta ? ` (${meta.total})` : ''}
          </button>
          <button role="tab" aria-selected={tab === 'rhythm'} className={tab === 'rhythm' ? 'active' : ''} onClick={() => setTab('rhythm')}>
            {s.rhythm}
          </button>
          {showInfo && (
            <button role="tab" aria-selected={tab === 'info'} className={tab === 'info' ? 'active' : ''} onClick={() => setTab('info')}>
              {s.aboutSpecies}
            </button>
          )}
        </div>

        {tab === 'info' ? (
          <div className="sheet-body">
            <ReferencePanel api={api} s={s} sci={sci} onPlay={stop} />
            <SpeciesInfoPanel s={s} lang={lang} state={info} />
          </div>
        ) : tab === 'rhythm' ? (
          <div className="sheet-body">
            <RhythmPanel api={api} s={s} lang={lang} sci={sci} minConfidence={minConfidence} />
          </div>
        ) : (
        <>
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
          {notice && <p className="notice">{notice}</p>}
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
                <button className="rec-delete" onClick={() => askDelete(r)} aria-label={s.deleteRecording} title={s.deleteRecording}>
                  🗑
                </button>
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
        </>
        )}
      </div>
      {toDelete && (
        <ConfirmDialog
          title={s.deleteTitle}
          confirmLabel={deleting ? s.deleting : s.delete}
          cancelLabel={s.cancel}
          busy={deleting}
          error={deleteError}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
        >
          <p>
            <b>{meta?.common_name ?? commonName}</b>
            <br />
            {toDelete.date} {toDelete.time} · {pct(toDelete.confidence)} {s.confidence}
          </p>
          <p className="muted small">{s.deleteBody}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
