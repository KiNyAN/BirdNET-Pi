/**
 * Species facts fetched live in the browser from Wikidata (CC0) and Wikipedia (CC BY-SA).
 * Nothing is sent to or stored on the BirdNET-Pi: requests go straight from the viewer's
 * browser to Wikimedia, and results are only kept in memory while the page is open.
 */
import type { Lang } from './i18n';

export type Topic = 'appearance' | 'habitat' | 'breeding' | 'diet' | 'status';
export const TOPICS: Topic[] = ['appearance', 'habitat', 'breeding', 'diet', 'status'];

export interface InfoSection {
  topic: Topic;
  /** The article's own heading(s) the text came from. */
  headings: string[];
  text: string;
  truncated: boolean;
  lang: Lang;
  url: string;
}

export interface Measure {
  min: number;
  max: number;
  unit: string;
}

export interface SpeciesInfo {
  scientificName: string;
  wikidataId: string | null;
  intro: { text: string; truncated: boolean; lang: Lang; url: string } | null;
  sections: Partial<Record<Topic, InfoSection>>;
  length: Measure | null;
  wingspan: Measure | null;
  mass: Measure | null;
  iucn: { code: string | null; label: string } | null;
  articles: { lang: Lang; title: string; url: string }[];
  /** Some requests failed (e.g. offline or rate-limited); the result may lack sections. */
  partial: boolean;
}

const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const wikipedia = (lang: Lang) => `https://${lang}.wikipedia.org/w/api.php`;

async function getJson<T>(base: string, params: Record<string, string>): Promise<T> {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
  const res = await fetch(`${base}?${q}`);
  if (!res.ok) throw new Error(`${new URL(base).host}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/* ---------------- Wikidata ---------------- */

const IUCN: Record<string, string> = {
  Q211005: 'LC',
  Q719675: 'NT',
  Q278113: 'VU',
  Q11394: 'EN',
  Q219127: 'CR',
  Q239509: 'EW',
  Q237350: 'EX',
  Q3245245: 'DD',
};

// Units converted to the one we display for that measure.
const UNITS: Record<string, { unit: 'cm' | 'g'; factor: number }> = {
  Q174728: { unit: 'cm', factor: 1 }, // centimetre
  Q174789: { unit: 'cm', factor: 0.1 }, // millimetre
  Q11573: { unit: 'cm', factor: 100 }, // metre
  Q41803: { unit: 'g', factor: 1 }, // gram
  Q11570: { unit: 'g', factor: 1000 }, // kilogram
};

interface Snak {
  datavalue?: { value: unknown };
}
interface Claim {
  mainsnak: Snak;
  rank: 'preferred' | 'normal' | 'deprecated';
  qualifiers?: Record<string, Snak[]>;
}
interface Entity {
  id: string;
  claims?: Record<string, Claim[]>;
  sitelinks?: Record<string, { title: string }>;
  labels?: Record<string, { value: string }>;
}

function claims(e: Entity, prop: string): Claim[] {
  const all = (e.claims?.[prop] ?? []).filter((c) => c.rank !== 'deprecated' && c.mainsnak.datavalue);
  const preferred = all.filter((c) => c.rank === 'preferred');
  return preferred.length ? preferred : all;
}

const ADULT = 'Q78101716';
const qualifierIds = (c: Claim, prop: string) => (c.qualifiers?.[prop] ?? []).map((q) => (q.datavalue?.value as { id?: string } | undefined)?.id);

/** True for a measurement of the adult bird, not e.g. of the egg or a newborn chick. */
function isAdult(c: Claim): boolean {
  const roles = qualifierIds(c, 'P3831'); // object has role
  if (roles.length) return roles.includes(ADULT);
  return !c.qualifiers?.P642 && !c.qualifiers?.P518 && !c.qualifiers?.P1013; // of / applies to part / criterion
}

/** Min/max over all adult values of a quantity property (e.g. male and female mass), in cm or g. */
export function measure(e: Entity, prop: string): Measure | null {
  const values: number[] = [];
  let unit = '';
  for (const c of claims(e, prop).filter(isAdult)) {
    const v = c.mainsnak.datavalue!.value as { amount: string; unit: string };
    const u = UNITS[v.unit.split('/').pop() ?? ''];
    const amount = Number(v.amount);
    if (!u || !Number.isFinite(amount) || amount <= 0) continue;
    values.push(Math.round(amount * u.factor * 10) / 10);
    unit = u.unit;
  }
  if (!values.length) return null;
  return { min: Math.min(...values), max: Math.max(...values), unit };
}

async function findEntity(sci: string): Promise<Entity | null> {
  const search = await getJson<{ query: { search: { title: string }[] } }>(WIKIDATA, {
    action: 'query',
    list: 'search',
    srsearch: `haswbstatement:"P225=${sci.replace(/"/g, '')}"`,
    srlimit: '1',
  });
  const id = search.query.search[0]?.title;
  if (!id) return null;
  const res = await getJson<{ entities: Record<string, Entity> }>(WIKIDATA, {
    action: 'wbgetentities',
    ids: id,
    props: 'claims|sitelinks',
    sitefilter: 'dawiki|enwiki',
  });
  return res.entities[id] ?? null;
}

async function labelOf(id: string, lang: Lang): Promise<string | null> {
  const res = await getJson<{ entities: Record<string, Entity> }>(WIKIDATA, {
    action: 'wbgetentities',
    ids: id,
    props: 'labels',
    languages: lang === 'en' ? 'en' : `${lang}|en`,
  });
  const labels = res.entities[id]?.labels ?? {};
  return labels[lang]?.value ?? labels.en?.value ?? null;
}

/* ---------------- Wikipedia ---------------- */

export interface Section {
  level: number;
  title: string;
  text: string;
}

/** Splits a plain-text extract (exsectionformat=wiki) into the intro and its sections. */
export function splitExtract(extract: string): { intro: string; sections: Section[] } {
  const sections: Section[] = [];
  let intro = '';
  let current: Section | null = null;
  for (const line of extract.split('\n')) {
    const m = /^(={2,6})\s*(.*?)\s*\1\s*$/.exec(line);
    if (m) {
      current = { level: m[1].length, title: m[2], text: '' };
      sections.push(current);
    } else if (current) current.text += line + '\n';
    else intro += line + '\n';
  }
  const tidy = (t: string) => t.replace(/\n{3,}/g, '\n\n').trim();
  sections.forEach((s) => (s.text = tidy(s.text)));
  return { intro: tidy(intro), sections };
}

// Order matters: "Ynglebiologi" must be breeding, not habitat; "Fødesøgning" is diet.
const SKIP = /kilde|reference|ekstern|henvisning|note|litteratur|se også|galleri|systematik|taksonomi|navn|etymolog|underart|taxonomy|systematic|subspecies|references|external|further|see also|gallery|culture|kultur|bibliograph|citation/;
const MATCHERS: [Topic, RegExp][] = [
  ['breeding', /yngl|(^|\s)rede|redebyg|formering|reproduk|breeding|nest|reproduction/],
  ['diet', /føde|fød|ernæring|diet|feeding|food|forag/],
  ['status', /status|bestand|bevaring|truet|rødlist|forekomst i danmark|conservation|population|threat/],
  ['appearance', /kendetegn|udseende|beskrivelse|karakter|fjerdragt|størrelse|kendemærke|kendetræk|description|appearance|identification|plumage|morpholog/],
  ['habitat', /levevis|levested|adfærd|biologi|økologi|habitat|udbredelse|træk|behaviou?r|ecology|distribution|migration/],
];

export function topicOf(heading: string): Topic | null {
  const h = heading.toLowerCase();
  if (SKIP.test(h)) return null;
  for (const [topic, re] of MATCHERS) if (re.test(h)) return topic;
  return null;
}

/** Cuts text to about `max` characters at a sentence or paragraph end. */
export function clip(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('\n\n'));
  return { text: (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + ' …').trim(), truncated: true };
}

const SECTION_MAX = 1400;
const INTRO_MAX = 700;

interface Article {
  lang: Lang;
  title: string;
  url: string;
  intro: string;
  sections: Section[];
}

async function fetchArticle(lang: Lang, title: string): Promise<Article | null> {
  const res = await getJson<{ query?: { pages: { missing?: boolean; title: string; extract?: string; fullurl?: string }[] } }>(wikipedia(lang), {
    action: 'query',
    prop: 'extracts|info',
    inprop: 'url',
    explaintext: '1',
    exsectionformat: 'wiki',
    redirects: '1',
    titles: title,
  });
  const page = res.query?.pages[0];
  if (!page || page.missing || !page.extract) return null;
  const url = page.fullurl ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`;
  return { lang, title: page.title, url, ...splitExtract(page.extract) };
}

/** Groups an article's sections by topic, joining several matching sections into one. */
export function topicsOf(article: Article): Partial<Record<Topic, InfoSection>> {
  const out: Partial<Record<Topic, { headings: string[]; parts: string[]; anchor: string }>> = {};
  // A subsection without a topic of its own (e.g. "Han" under "Kendetegn") belongs to its parent's topic.
  const parents: { level: number; topic: Topic | null | 'skip' }[] = [];
  for (const s of article.sections) {
    while (parents.length && parents[parents.length - 1].level >= s.level) parents.pop();
    const inherited = parents[parents.length - 1]?.topic ?? null;
    const own = SKIP.test(s.title.toLowerCase()) || inherited === 'skip' ? 'skip' : topicOf(s.title);
    const effective = own ?? inherited;
    parents.push({ level: s.level, topic: effective });
    if (!effective || effective === 'skip' || !s.text) continue;
    const topic = effective;
    const entry = (out[topic] ??= { headings: [], parts: [], anchor: s.title });
    entry.headings.push(s.title);
    entry.parts.push(entry.parts.length ? `${s.title}\n${s.text}` : s.text);
  }
  const result: Partial<Record<Topic, InfoSection>> = {};
  for (const topic of TOPICS) {
    const e = out[topic];
    if (!e) continue;
    const { text, truncated } = clip(e.parts.join('\n\n'), SECTION_MAX);
    result[topic] = { topic, headings: e.headings, text, truncated, lang: article.lang, url: `${article.url}#${encodeURIComponent(e.anchor.replace(/ /g, '_'))}` };
  }
  return result;
}

/**
 * Body length from article text, for species where Wikidata has none:
 * "en længde på 12,5-14 centimeter", "cirka 27 centimeter lang", "12.5–14.0 cm (4.9–5.5 in) long".
 */
export function lengthFromText(text: string): Measure | null {
  const re = /(\d+(?:[.,]\d+)?)(?:\s*(?:[-–]|til|to)\s*(\d+(?:[.,]\d+)?))?\s*(?:centimeter|cm)\b/gi;
  for (let m; (m = re.exec(text)); ) {
    const around = text.slice(Math.max(0, m.index - 40), re.lastIndex + 30).toLowerCase();
    if (!/længde|lang\b|stor\b|long\b|length/.test(around) || /vingefang|wingspan|hale|tail|næb|bill/.test(around)) continue;
    const n = (v: string) => Number(v.replace(',', '.'));
    const min = n(m[1]);
    const max = m[2] ? n(m[2]) : min;
    if (min > 0 && max >= min && max < 200) return { min, max, unit: 'cm' };
  }
  return null;
}

/* ---------------- Public API ---------------- */

const cache = new Map<string, Promise<SpeciesInfo>>();

/** Facts about a species, in `lang` where Wikipedia has it, falling back to the other language. */
export function speciesInfo(sci: string, lang: Lang): Promise<SpeciesInfo> {
  const key = `${lang}:${sci}`;
  let p = cache.get(key);
  if (!p) {
    p = load(sci, lang);
    cache.set(key, p);
    // Keep only complete results, so a later open retries after a network error.
    p.then((info) => info.partial && cache.delete(key)).catch(() => cache.delete(key));
  }
  return p;
}

async function load(sci: string, lang: Lang): Promise<SpeciesInfo> {
  let entity: Entity | null = null;
  let failure: unknown = null; // a network/HTTP error, as opposed to "no such article"
  try {
    entity = await findEntity(sci);
  } catch (e) {
    failure = e; // Wikipedia alone still works via the scientific-name redirect
  }

  const other: Lang = lang === 'da' ? 'en' : 'da';
  const titleFor = (l: Lang) => entity?.sitelinks?.[`${l}wiki`]?.title ?? (entity ? null : sci);

  const fetchSafe = async (l: Lang) => {
    const title = titleFor(l);
    if (!title) return null;
    try {
      return await fetchArticle(l, title);
    } catch (e) {
      failure ??= e;
      return null;
    }
  };
  const [primary, secondary] = await Promise.all([fetchSafe(lang), fetchSafe(other)]);
  if (!primary && !secondary) {
    if (failure) throw failure;
    if (!entity) throw new Error('not found');
  }

  const sections: Partial<Record<Topic, InfoSection>> = { ...(secondary ? topicsOf(secondary) : {}), ...(primary ? topicsOf(primary) : {}) };
  const introFrom = primary?.intro ? primary : secondary;
  const intro = introFrom?.intro ? { ...clip(introFrom.intro, INTRO_MAX), lang: introFrom.lang, url: introFrom.url } : null;

  let iucn: SpeciesInfo['iucn'] = null;
  const status = entity && claims(entity, 'P141')[0];
  if (status) {
    const id = (status.mainsnak.datavalue!.value as { id: string }).id;
    const label = await labelOf(id, lang).catch((e: unknown) => {
      failure ??= e;
      return null;
    });
    iucn = { code: IUCN[id] ?? null, label: label ?? IUCN[id] ?? id };
  }

  return {
    scientificName: sci,
    wikidataId: entity?.id ?? null,
    intro,
    sections,
    length:
      (entity && measure(entity, 'P2043')) ??
      lengthFromText(`${intro?.text ?? ''}\n${sections.appearance?.text ?? ''}`),
    wingspan: entity ? measure(entity, 'P2050') : null,
    mass: entity ? measure(entity, 'P2067') : null,
    iucn,
    partial: failure !== null,
    articles: [primary, secondary].filter((a): a is Article => a !== null).map(({ lang, title, url }) => ({ lang, title, url })),
  };
}

export function formatMeasure(m: Measure, lang: Lang): string {
  const n = (v: number) => v.toLocaleString(lang === 'da' ? 'da-DK' : 'en-GB', { maximumFractionDigits: 1 });
  return m.min === m.max ? `${n(m.min)} ${m.unit}` : `${n(m.min)}–${n(m.max)} ${m.unit}`;
}
