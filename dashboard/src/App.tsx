import { useCallback, useEffect, useMemo, useState } from 'react';
import { Api } from './api';
import { AchievementsSheet } from './components/AchievementsSheet';
import { AllSpeciesSheet } from './components/AllSpeciesSheet';
import { CalendarSheet } from './components/CalendarSheet';
import { HealthWidget } from './components/HealthWidget';
import { SettingsPanel } from './components/SettingsPanel';
import { SpeciesSheet, type SpeciesTab } from './components/SpeciesSheet';
import { AudioWidget, HourlyWidget, LatestWidget, RecentWidget, SpeciesWidget, SpectrogramWidget, StatsWidget } from './components/Widgets';
import { localDateString } from './format';
import { healthItems } from './health';
import { usePolling, useNow } from './hooks';
import { t } from './i18n';
import { loadSettings, saveSettings, type Settings, type WidgetId } from './settings';
import type { CalendarRow } from './types';

export function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [date, setDate] = useState<string>(''); // '' = follow today
  const [selected, setSelected] = useState<{ sci: string; name: string; fromAchievements?: boolean; tab?: SpeciesTab } | null>(null);
  const closeSheet = useCallback(() => setSelected(null), []);
  const [showAll, setShowAll] = useState(false);
  const closeAll = useCallback(() => setShowAll(false), []);
  const [showAchievements, setShowAchievements] = useState(false);
  const closeAchievements = useCallback(() => setShowAchievements(false), []);
  const [showCalendar, setShowCalendar] = useState(false);
  const closeCalendar = useCallback(() => setShowCalendar(false), []);
  const openFromCalendar = useCallback((r: CalendarRow) => setSelected({ sci: r.scientific_name, name: r.common_name, tab: 'rhythm' }), []);
  const [dataVersion, setDataVersion] = useState(0); // bumped after a deletion to refresh all panels
  const now = useNow();
  const s = t(settings.lang);
  const api = useMemo(() => new Api(settings.apiBase), [settings.apiBase]);

  const today = localDateString(now);
  const day = date || today;
  const isToday = day === today;
  const refresh = settings.refreshSeconds;
  const minConf = settings.minConfidence;

  useEffect(() => saveSettings(settings), [settings]);
  // "s" opens settings even when the gear is hidden (?settings=0), e.g. with a keyboard on the kiosk.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 's' && !(e.target instanceof HTMLInputElement)) setShowSettings(true);
      if (e.key === 'Escape') setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.style.fontSize = `${settings.scale * 16}px`;
    document.documentElement.lang = settings.lang;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', settings.theme === 'light' ? '#f3f5f1' : '#0f1412');
  }, [settings.theme, settings.scale, settings.lang]);

  const summary = usePolling(() => api.summary(), refresh, [api, dataVersion]);
  const detections = usePolling(() => api.detections(day, settings.recentCount, minConf), refresh, [api, day, settings.recentCount, minConf, dataVersion]);
  const species = usePolling(() => api.species(day, minConf), refresh, [api, day, minConf, dataVersion]);
  const hourly = usePolling(() => api.hourly(day, minConf), refresh, [api, day, minConf, dataVersion]);
  // Hiding the health panel also turns off its requests and the alerts at the top.
  const showHealth = settings.widgets.includes('health');
  const health = usePolling(async () => (showHealth ? api.health() : null), refresh, [api, showHealth]);
  const backup = usePolling(async () => (showHealth ? api.backup().catch(() => null) : null), Math.max(refresh, 300), [api, showHealth]);
  const healthAge = health.updatedAt ? Math.max(0, (now.getTime() - health.updatedAt.getTime()) / 1000) : 0;
  const healthRows = health.data && !health.error ? healthItems(health.data, backup.data, healthAge, now, s, settings.lang) : null;
  const alerts = (healthRows ?? []).filter((item) => item.alert);

  useEffect(() => {
    if (summary.data) document.title = `${summary.data.site_name} – dashboard`;
  }, [summary.data]);

  const latest = isToday && !minConf ? summary.data?.latest ?? null : detections.data?.detections[0] ?? null;
  const offline = summary.error !== null;

  const render = (w: WidgetId) => {
    switch (w) {
      case 'latest':
        return <LatestWidget key={w} api={api} s={s} detection={latest} now={now} showImages={settings.showImages} />;
      case 'stats':
        return (
          <StatsWidget
            key={w}
            s={s}
            summary={summary.data}
            isToday={isToday && !minConf}
            dayCount={species.data ? species.data.species.reduce((n, r) => n + r.count, 0) : null}
            daySpecies={species.data?.species.length ?? null}
            onAllSpecies={() => setShowAll(true)}
          />
        );
      case 'hourly':
        return <HourlyWidget key={w} s={s} hours={hourly.data?.hours ?? null} highlightHour={isToday ? now.getHours() : null} />;
      case 'species':
        return <SpeciesWidget key={w} api={api} s={s} species={species.data?.species ?? null} showImages={settings.showImages} onSelect={(r) => setSelected({ sci: r.scientific_name, name: r.common_name })} />;
      case 'recent':
        return <RecentWidget key={w} api={api} s={s} detections={detections.data?.detections ?? null} now={now} />;
      case 'spectrogram':
        return <SpectrogramWidget key={w} api={api} s={s} refreshSeconds={refresh} />;
      case 'audio':
        return <AudioWidget key={w} api={api} s={s} />;
      case 'health':
        return <HealthWidget key={w} s={s} items={healthRows} failed={health.error !== null} />;
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="title">
          <span className={`dot ${offline ? 'bad' : 'good'}`} title={offline ? s.offline : `${s.updated} ${summary.updatedAt?.toLocaleTimeString() ?? ''}`} />
          <h1>{summary.data?.site_name ?? 'BirdNET-Pi'}</h1>
        </div>
        <div className="controls">
          <input type="date" value={day} max={today} onChange={(e) => setDate(e.target.value === today ? '' : e.target.value)} />
          {!isToday && <button onClick={() => setDate('')}>{s.today}</button>}
          <button className="all-species-btn" onClick={() => setShowAll(true)} title={s.allSpeciesTitle} aria-label={s.allSpeciesTitle}>
            ☰ <span className="label">{s.allSpecies}</span>
          </button>
          <button className="all-species-btn" onClick={() => setShowAchievements(true)} title={s.achievementsTitle} aria-label={s.achievementsTitle}>
            🏆 <span className="label">{s.achievements}</span>
          </button>
          <button className="all-species-btn" onClick={() => setShowCalendar(true)} title={s.calendarTitle} aria-label={s.calendarTitle}>
            📅 <span className="label">{s.calendar}</span>
          </button>
          <span className="clock">{now.toLocaleTimeString(settings.lang === 'da' ? 'da-DK' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
          {settings.showSettingsButton && (
            <button className="gear" onClick={() => setShowSettings(true)} title={s.settings} aria-label={s.settings}>
              ⚙
            </button>
          )}
        </div>
      </header>
      {offline && <div className="banner">{s.offline}</div>}
      {alerts.length > 0 && (
        <div className={`health-alert ${alerts.some((item) => item.level === 'bad') ? 'bad' : ''}`} role="alert">
          {alerts.map((item) => (
            <p key={item.id}>⚠️ {item.alert}</p>
          ))}
        </div>
      )}
      <main className="grid">{settings.widgets.map(render)}</main>
      {showAll && (
        <AllSpeciesSheet
          api={api}
          s={s}
          lang={settings.lang}
          minConfidence={minConf}
          showImages={settings.showImages}
          dataVersion={dataVersion}
          childOpen={selected !== null}
          onSelect={(r) => setSelected({ sci: r.scientific_name, name: r.common_name })}
          onClose={closeAll}
        />
      )}
      {showAchievements && (
        <AchievementsSheet
          api={api}
          s={s}
          lang={settings.lang}
          showImages={settings.showImages}
          dataVersion={dataVersion}
          childOpen={selected !== null}
          onSelect={(r, found) => setSelected({ sci: r.scientific_name, name: r.common_name, fromAchievements: true, tab: found ? 'recordings' : 'info' })}
          onClose={closeAchievements}
        />
      )}
      {showCalendar && (
        <CalendarSheet
          api={api}
          s={s}
          lang={settings.lang}
          minConfidence={minConf}
          dataVersion={dataVersion}
          childOpen={selected !== null}
          onSelect={openFromCalendar}
          onClose={closeCalendar}
        />
      )}
      {selected && (
        <SpeciesSheet
          api={api}
          s={s}
          sci={selected.sci}
          commonName={selected.name}
          day={day}
          minConfidence={selected.fromAchievements ? 0 : minConf}
          initialTab={selected.tab}
          showImages={settings.showImages}
          lang={settings.lang}
          showInfo={settings.showSpeciesInfo}
          onClose={closeSheet}
          onDeleted={() => setDataVersion((v) => v + 1)}
        />
      )}
      {showSettings && <SettingsPanel s={s} settings={settings} onChange={setSettings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
