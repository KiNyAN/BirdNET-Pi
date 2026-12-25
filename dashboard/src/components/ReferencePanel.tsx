import { useEffect, useRef, useState } from 'react';
import type { Api } from '../api';
import { pct } from '../format';
import type { Strings } from '../i18n';
import type { Recording, ReferenceSounds } from '../types';
import { ClipSpectrogram } from './ClipSpectrogram';
import { ReferenceSpectrogram } from './ReferenceSpectrogram';

const OWN = 'own';
const duration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** "CC BY-NC-SA 4.0" from a Creative Commons licence URL. */
function licenseName(url: string): string | null {
  const m = /creativecommons\.org\/(?:licenses|publicdomain)\/([a-z-]+)\/([\d.]+)/.exec(url);
  if (!m) return null;
  return m[1] === 'zero' ? `CC0 ${m[2]}` : `CC ${m[1].toUpperCase()} ${m[2]}`;
}

/** Plays the station's best recording of a species next to verified ones from xeno-canto. */
export function ReferencePanel({ api, s, sci, onPlay }: { api: Api; s: Strings; sci: string; onPlay: () => void }) {
  const [sounds, setSounds] = useState<ReferenceSounds | null>(null);
  const [own, setOwn] = useState<Recording | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSounds(null);
    api
      .reference(sci)
      .then((r) => !cancelled && setSounds(r))
      .catch(() => !cancelled && setSounds({ status: 'unavailable', xc_name: null, recordings: [] }));
    return () => {
      cancelled = true;
    };
  }, [api, sci, attempt]);

  useEffect(() => {
    let cancelled = false;
    setOwn(null);
    api
      .recordings(sci, { sort: 'confidence', limit: 30, offset: 0, minConfidence: 0 })
      .then((r) => !cancelled && setOwn(r.recordings.find((rec) => rec.file_exists) ?? null))
      .catch(() => undefined); // the references are still useful on their own
    return () => {
      cancelled = true;
    };
  }, [api, sci]);

  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(null);
  };
  useEffect(() => stop, [sci]);

  const toggle = (id: string, url: string) => {
    const same = playing === id;
    stop();
    setFailed(null);
    if (same) return;
    onPlay();
    // A new element each time, so late events from the previous sound cannot be mistaken for this one's.
    const a = new Audio(url);
    const current = (then: () => void) => () => {
      if (audio.current === a) then();
    };
    const fail = current(() => {
      stop();
      setFailed(id);
    });
    a.onended = current(stop);
    a.onerror = fail;
    audio.current = a;
    setPlaying(id);
    a.play().catch(fail);
  };

  const row = (
    id: string,
    url: string,
    title: string,
    detail: React.ReactNode,
    image: (audio: HTMLAudioElement | null, onClick: () => void) => React.ReactNode,
  ) => (
    <li key={id} className={playing === id ? 'playing' : ''}>
      <button className="clip" onClick={() => toggle(id, url)} aria-label={`${playing === id ? s.stop : s.play}: ${title}`}>
        {playing === id ? '■' : '▶'}
      </button>
      <div className="rec-main">
        <div>
          <b>{title}</b>
        </div>
        <div className="muted small">{detail}</div>
        {failed === id && <div className="small reference-failed">{s.referencePlayError}</div>}
      </div>
      {image(playing === id ? audio.current : null, () => toggle(id, url))}
    </li>
  );

  return (
    <section className="reference">
      <h3>{s.reference}</h3>
      <ul className="rec-list">
        {own && row(OWN, api.url(own.clip_url), s.referenceOwn, `${own.date} ${own.time.slice(0, 5)} · ${pct(own.confidence)} ${s.confidence}`, (a, onClick) => (
          <ClipSpectrogram src={api.url(own.spectrogram_url)} audio={a} onClick={onClick} />
        ))}
        {sounds?.recordings.map((r) =>
          row(
            r.id,
            r.audio_url,
            s.referenceKinds[r.kind],
            <>
              {[r.country, duration(r.seconds), r.recordist].filter(Boolean).join(' · ')}{' '}
              {r.license_url && (
                <a href={r.license_url} target="_blank" rel="noreferrer noopener">
                  {licenseName(r.license_url) ?? s.license}
                </a>
              )}{' '}
              <a href={r.page_url} target="_blank" rel="noreferrer noopener" title={s.referenceOpen}>
                XC{r.id}
              </a>
            </>,
            (a, onClick) =>
              r.spectrogram_url && <ReferenceSpectrogram src={r.spectrogram_url} fullSrc={r.full_spectrogram_url} audio={a} onClick={onClick} />,
          ),
        )}
      </ul>
      {!sounds && <p className="muted small">{s.loading}</p>}
      {sounds?.status === 'no_key' && (
        <p className="muted small">
          {s.referenceNoKey}{' '}
          <a href="https://xeno-canto.org/account" target="_blank" rel="noreferrer noopener">
            {s.referenceGetKey}
          </a>
        </p>
      )}
      {sounds?.status === 'bad_key' && <p className="banner">{s.referenceBadKey}</p>}
      {sounds?.status === 'unavailable' && (
        <p className="muted small">
          {s.referenceError} <button onClick={() => setAttempt((n) => n + 1)}>{s.retry}</button>
        </p>
      )}
      {sounds?.status === 'ok' && (
        <p className="muted small">
          {sounds.recordings.length ? s.referenceSource : s.referenceEmpty}
          {sounds.xc_name && ` ${s.referenceName(sounds.xc_name)}`}
        </p>
      )}
    </section>
  );
}
