import type { Lang } from './i18n';

export const ALL_WIDGETS = ['latest', 'stats', 'hourly', 'species', 'recent', 'spectrogram', 'audio', 'health'] as const;
export type WidgetId = (typeof ALL_WIDGETS)[number];

export interface Settings {
  widgets: WidgetId[]; // visible panels, in display order
  refreshSeconds: number;
  minConfidence: number;
  theme: 'dark' | 'light';
  scale: number;
  lang: Lang;
  showImages: boolean;
  showSpeciesInfo: boolean;
  recentCount: number;
  apiBase: string;
  showSettingsButton: boolean;
}

export const DEFAULTS: Settings = {
  widgets: ['latest', 'stats', 'hourly', 'species', 'recent', 'health'],
  refreshSeconds: 30,
  minConfidence: 0,
  theme: 'dark',
  scale: 1,
  lang: 'da',
  showImages: true,
  showSpeciesInfo: true,
  recentCount: 12,
  apiBase: '',
  showSettingsButton: true,
};

const STORAGE_KEY = 'birdnet-dashboard-settings';

/** Panels that existed before saved settings began to include `knownWidgets`. */
const FIRST_WIDGETS: readonly WidgetId[] = ['latest', 'stats', 'hourly', 'species', 'recent', 'spectrogram', 'audio'];

/** Settings as stored; `knownWidgets` tells a panel the user has hidden from one added later. */
type SavedSettings = Partial<Settings> & { knownWidgets?: WidgetId[] };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function sanitize(raw: Partial<Settings>): Settings {
  const s = { ...DEFAULTS, ...raw };
  return {
    widgets: Array.isArray(s.widgets)
      ? s.widgets.filter((w, i, arr): w is WidgetId => ALL_WIDGETS.includes(w as WidgetId) && arr.indexOf(w) === i)
      : DEFAULTS.widgets,
    refreshSeconds: clamp(Number(s.refreshSeconds) || DEFAULTS.refreshSeconds, 5, 3600),
    minConfidence: clamp(Number(s.minConfidence) || 0, 0, 1),
    theme: s.theme === 'light' ? 'light' : 'dark',
    scale: clamp(Number(s.scale) || 1, 0.6, 3),
    lang: s.lang === 'en' ? 'en' : 'da',
    showImages: Boolean(s.showImages),
    showSpeciesInfo: Boolean(s.showSpeciesInfo),
    recentCount: clamp(Math.round(Number(s.recentCount) || DEFAULTS.recentCount), 1, 100),
    apiBase: typeof s.apiBase === 'string' ? s.apiBase : '',
    showSettingsButton: Boolean(s.showSettingsButton),
  };
}

/** URL parameters override saved settings, so a kiosk can open a fixed layout. */
function fromUrl(search: string): Partial<Settings> {
  const p = new URLSearchParams(search);
  const out: Partial<Settings> = {};
  if (p.has('widgets')) out.widgets = p.get('widgets')!.split(',').map((w) => w.trim()) as WidgetId[];
  if (p.has('refresh')) out.refreshSeconds = Number(p.get('refresh'));
  if (p.has('minconf')) out.minConfidence = Number(p.get('minconf'));
  if (p.has('theme')) out.theme = p.get('theme') as Settings['theme'];
  if (p.has('scale')) out.scale = Number(p.get('scale'));
  if (p.has('lang')) out.lang = p.get('lang') as Lang;
  if (p.has('images')) out.showImages = p.get('images') !== '0';
  if (p.has('info')) out.showSpeciesInfo = p.get('info') !== '0';
  if (p.has('recent')) out.recentCount = Number(p.get('recent'));
  if (p.has('api')) out.apiBase = p.get('api')!;
  if (p.has('settings')) out.showSettingsButton = p.get('settings') !== '0';
  return out;
}

export function loadSettings(): Settings {
  let saved: SavedSettings = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
  } catch {
    saved = {};
  }
  if (Array.isArray(saved.widgets)) {
    const known = saved.knownWidgets ?? FIRST_WIDGETS;
    saved.widgets = [...saved.widgets, ...DEFAULTS.widgets.filter((w) => !known.includes(w))];
  }
  return sanitize({ ...saved, ...fromUrl(window.location.search) });
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, knownWidgets: ALL_WIDGETS }));
  } catch {
    // storage may be unavailable (private mode); settings then live for this session only
  }
}

export function settingsToUrl(s: Settings): string {
  const p = new URLSearchParams();
  p.set('widgets', s.widgets.join(','));
  if (s.refreshSeconds !== DEFAULTS.refreshSeconds) p.set('refresh', String(s.refreshSeconds));
  if (s.minConfidence) p.set('minconf', String(s.minConfidence));
  if (s.theme !== DEFAULTS.theme) p.set('theme', s.theme);
  if (s.scale !== 1) p.set('scale', String(s.scale));
  if (s.lang !== DEFAULTS.lang) p.set('lang', s.lang);
  if (!s.showImages) p.set('images', '0');
  if (!s.showSpeciesInfo) p.set('info', '0');
  if (s.recentCount !== DEFAULTS.recentCount) p.set('recent', String(s.recentCount));
  if (s.apiBase) p.set('api', s.apiBase);
  const url = new URL(window.location.href);
  url.search = p.toString();
  return url.toString();
}
