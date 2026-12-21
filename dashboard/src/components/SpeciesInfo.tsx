import { useEffect, useState } from 'react';
import type { Lang, Strings } from '../i18n';
import { formatMeasure, speciesInfo, TOPICS, type SpeciesInfo } from '../speciesInfo';

export function useSpeciesInfo(sci: string, lang: Lang, enabled: boolean) {
  const [info, setInfo] = useState<SpeciesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setInfo(null);
    setError(null);
    if (!enabled) return;
    let cancelled = false;
    speciesInfo(sci, lang)
      .then((i) => !cancelled && setInfo(i))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [sci, lang, enabled, attempt]);
  return { info, error, loading: enabled && !info && !error, retry: () => setAttempt((n) => n + 1) };
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** One line of key facts for the sheet header, next to the bird image. */
export function SpeciesFacts({ info, s, lang, onClick }: { info: SpeciesInfo | null; s: Strings; lang: Lang; onClick: () => void }) {
  if (!info) return null;
  const parts: string[] = [];
  if (info.length) parts.push(`${s.length} ${formatMeasure(info.length, lang)}`);
  if (info.iucn) parts.push(`${cap(info.iucn.label)}${info.iucn.code ? ` (${info.iucn.code})` : ''}`);
  return (
    <button className="facts-line" onClick={onClick} title={s.aboutSpecies}>
      ℹ︎ {parts.length ? parts.join(' · ') : s.aboutSpecies}
    </button>
  );
}

function Paragraphs({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n+/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </>
  );
}

export function SpeciesInfoPanel({ s, lang, state }: { s: Strings; lang: Lang; state: ReturnType<typeof useSpeciesInfo> }) {
  const { info, error, loading, retry } = state;
  if (loading) return <p className="muted">{s.loading}</p>;
  if (error || !info)
    return (
      <div className="banner">
        {error === 'not found' ? s.infoNotFound : s.infoError}{' '}
        <button onClick={retry}>{s.retry}</button>
      </div>
    );

  const otherLang = (l: Lang) => (l !== lang ? <span className="lang-tag">{s.fromWikipedia(l)}</span> : null);
  const facts: [string, string][] = [];
  if (info.length) facts.push([s.length, formatMeasure(info.length, lang)]);
  if (info.wingspan) facts.push([s.wingspan, formatMeasure(info.wingspan, lang)]);
  if (info.mass) facts.push([s.mass, formatMeasure(info.mass, lang)]);
  if (info.iucn) facts.push([s.iucn, `${cap(info.iucn.label)}${info.iucn.code ? ` (${info.iucn.code})` : ''}`]);

  return (
    <div className="species-info">
      {facts.length > 0 && (
        <dl className="fact-grid">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {info.intro && (
        <section className="info-intro">
          <Paragraphs text={info.intro.text} />
          {otherLang(info.intro.lang)}
        </section>
      )}
      {TOPICS.map((topic) => {
        const sec = info.sections[topic];
        return (
          <section key={topic} className="info-section">
            <h3>
              {s.topics[topic]} {sec && otherLang(sec.lang)}
            </h3>
            {sec ? (
              <>
                <Paragraphs text={sec.text} />
                {sec.truncated && (
                  <a href={sec.url} target="_blank" rel="noreferrer noopener" className="small">
                    {s.readMore} →
                  </a>
                )}
              </>
            ) : (
              <p className="muted small">{s.infoMissing}</p>
            )}
          </section>
        );
      })}
      <footer className="info-source muted small">
        {s.infoSource}{' '}
        {info.articles.map((a) => (
          <a key={a.lang} href={a.url} target="_blank" rel="noreferrer noopener">
            {a.lang}.wikipedia: {a.title}
          </a>
        ))}
        {info.wikidataId && (
          <a href={`https://www.wikidata.org/wiki/${info.wikidataId}`} target="_blank" rel="noreferrer noopener">
            Wikidata {info.wikidataId}
          </a>
        )}
      </footer>
    </div>
  );
}
