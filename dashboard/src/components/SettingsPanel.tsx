import { useState } from 'react';
import type { Strings } from '../i18n';
import { ALL_WIDGETS, DEFAULTS, settingsToUrl, type Settings, type WidgetId } from '../settings';

export function SettingsPanel({ s, settings, onChange, onClose }: { s: Strings; settings: Settings; onChange: (next: Settings) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => onChange({ ...settings, [key]: value });

  // Visible widgets first (in their order), then the hidden ones.
  const ordered: WidgetId[] = [...settings.widgets, ...ALL_WIDGETS.filter((w) => !settings.widgets.includes(w))];

  const toggle = (w: WidgetId) =>
    set('widgets', settings.widgets.includes(w) ? settings.widgets.filter((x) => x !== w) : [...settings.widgets, w]);

  const move = (w: WidgetId, delta: number) => {
    const list = [...settings.widgets];
    const i = list.indexOf(w);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    set('widgets', list);
  };

  const copy = async () => {
    const url = settingsToUrl(settings);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt(s.copyUrl, url);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <aside className="settings" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{s.settings}</h2>
          <button onClick={onClose}>{s.close}</button>
        </header>

        <h3>{s.widgets}</h3>
        <ul className="widget-list">
          {ordered.map((w) => {
            const visible = settings.widgets.includes(w);
            return (
              <li key={w}>
                <label>
                  <input type="checkbox" checked={visible} onChange={() => toggle(w)} /> {s[w]}
                </label>
                {visible && (
                  <span>
                    <button onClick={() => move(w, -1)} title={s.moveUp}>↑</button>
                    <button onClick={() => move(w, 1)} title={s.moveDown}>↓</button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        <label className="field">
          {s.refresh}: {settings.refreshSeconds}
          <input type="range" min={5} max={300} step={5} value={settings.refreshSeconds} onChange={(e) => set('refreshSeconds', Number(e.target.value))} />
        </label>
        <label className="field">
          {s.minConfidence}: {Math.round(settings.minConfidence * 100)}%
          <input type="range" min={0} max={0.95} step={0.05} value={settings.minConfidence} onChange={(e) => set('minConfidence', Number(e.target.value))} />
        </label>
        <label className="field">
          {s.scale}: {Math.round(settings.scale * 100)}%
          <input type="range" min={0.6} max={2.5} step={0.1} value={settings.scale} onChange={(e) => set('scale', Number(e.target.value))} />
        </label>
        <label className="field">
          {s.recentCount}: {settings.recentCount}
          <input type="range" min={3} max={50} step={1} value={settings.recentCount} onChange={(e) => set('recentCount', Number(e.target.value))} />
        </label>
        <label className="field">
          {s.theme}
          <select value={settings.theme} onChange={(e) => set('theme', e.target.value as Settings['theme'])}>
            <option value="dark">{s.dark}</option>
            <option value="light">{s.light}</option>
          </select>
        </label>
        <label className="field">
          {s.language}
          <select value={settings.lang} onChange={(e) => set('lang', e.target.value as Settings['lang'])}>
            <option value="da">Dansk</option>
            <option value="en">English</option>
          </select>
        </label>
        <label className="field inline">
          <input type="checkbox" checked={settings.showImages} onChange={(e) => set('showImages', e.target.checked)} /> {s.showImages}
        </label>
        <label className="field inline">
          <input type="checkbox" checked={settings.showSpeciesInfo} onChange={(e) => set('showSpeciesInfo', e.target.checked)} /> {s.showSpeciesInfo}
        </label>
        <label className="field">
          {s.apiBase}
          <input type="text" placeholder="https://fugle-pi.local" value={settings.apiBase} onChange={(e) => set('apiBase', e.target.value.trim())} />
        </label>

        <div className="settings-actions">
          <button onClick={copy}>{copied ? s.copied : s.copyUrl}</button>
          <button onClick={() => onChange({ ...DEFAULTS })}>{s.reset}</button>
        </div>
      </aside>
    </div>
  );
}
