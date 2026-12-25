import type { Strings } from './i18n';
import type { BackupStatus, Health } from './types';

export type Level = 'good' | 'warn' | 'bad' | 'unknown';

export interface HealthItem {
  id: 'recording' | 'disk' | 'temperature' | 'wifi' | 'backup';
  label: string;
  value: string;
  detail: string;
  level: Level;
  /** Used share of the disk in percent, drawn as a bar. */
  meter?: number;
  /** Serious enough to also be shown at the top of the dashboard. */
  alert?: string;
}

function age(seconds: number, s: Strings): string {
  if (seconds < 60) return s.agoNow;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return s.agoMin(minutes);
  if (minutes < 48 * 60) return s.agoHour(Math.floor(minutes / 60));
  return s.agoDays(Math.floor(minutes / 1440));
}

function recordingItem(recording: Health['recording'], elapsed: number, s: Strings): HealthItem {
  const base = { id: 'recording' as const, label: s.healthRecording };
  if (recording.age_seconds === null) {
    return { ...base, value: s.healthUnknown, detail: s.recordingNone, level: 'bad', alert: s.recordingNone };
  }
  const seconds = recording.age_seconds + elapsed;
  const value = age(seconds, s);
  // Without any recent recording the time is that of the latest detection, so it is a minimum.
  if (recording.source === 'detection') {
    return { ...base, value, detail: s.recordingFromDetection, level: 'bad', alert: s.recordingStoppedAlert(value) };
  }
  if (seconds < Math.max(60, recording.length_seconds * 3)) return { ...base, value, detail: s.recordingOk, level: 'good' };
  if (seconds < 600) return { ...base, value, detail: s.recordingPaused, level: 'warn' };
  return { ...base, value, detail: s.recordingStopped, level: 'bad', alert: s.recordingStoppedAlert(value) };
}

function diskItem(disk: Health['disk'], s: Strings, lang: string): HealthItem {
  const base = { id: 'disk' as const, label: s.healthDisk };
  if (!disk) return { ...base, value: s.healthUnknown, detail: '', level: 'unknown' };
  const gb = (bytes: number) => (bytes / 1e9).toLocaleString(lang, { maximumFractionDigits: bytes < 10e9 ? 1 : 0 });
  const { used_percent: used, threshold_percent: threshold, when_full: whenFull } = disk;
  // Hovering just below the threshold is normal when old recordings are purged, but not when recording stops there.
  const bad = whenFull === 'stop' ? used >= threshold : used >= Math.max(98, threshold);
  const warn = whenFull === 'stop' ? used >= threshold - 10 : used >= threshold;
  return {
    ...base,
    value: `${gb(disk.free_bytes)} GB`,
    detail: `${s.diskOf(gb(disk.total_bytes), used)} ${whenFull === 'stop' ? s.diskStops(threshold) : s.diskPurges(threshold)}`,
    level: bad ? 'bad' : warn ? 'warn' : 'good',
    meter: used,
    alert: bad ? s.diskAlert(used) : undefined,
  };
}

function temperatureItem(celsius: number | null, s: Strings, lang: string): HealthItem {
  const base = { id: 'temperature' as const, label: s.healthTemperature };
  if (celsius === null) return { ...base, value: s.healthUnknown, detail: '', level: 'unknown' };
  const value = `${celsius.toLocaleString(lang, { maximumFractionDigits: 0 })} °C`;
  // A Raspberry Pi starts slowing down at 80 °C.
  if (celsius >= 80) return { ...base, value, detail: s.temperatureBad, level: 'bad', alert: s.temperatureAlert(value) };
  if (celsius >= 70) return { ...base, value, detail: s.temperatureWarn, level: 'warn' };
  return { ...base, value, detail: s.temperatureOk, level: 'good' };
}

function wifiItem(wifi: Health['wifi'], s: Strings): HealthItem {
  const base = { id: 'wifi' as const, label: s.healthWifi };
  if (!wifi) return { ...base, value: s.healthUnknown, detail: s.wifiNone, level: 'unknown' };
  if (!wifi.connected) return { ...base, value: s.wifiOff, detail: s.wifiOffDetail, level: 'warn' };
  const { signal_dbm: dbm, signal_percent: percent } = wifi;
  if (dbm === null && percent === null) return { ...base, value: s.healthUnknown, detail: '', level: 'unknown' };
  const [good, fair, weak] = dbm !== null ? [dbm >= -60, dbm >= -70, dbm >= -80] : [percent! >= 65, percent! >= 50, percent! >= 30];
  return {
    ...base,
    value: good ? s.wifiStrong : fair ? s.wifiFair : weak ? s.wifiWeak : s.wifiVeryWeak,
    detail: `${dbm !== null ? `${dbm} dBm.` : `${percent}%.`} ${fair ? s.wifiOkDetail : s.wifiWeakDetail}`,
    level: fair ? 'good' : weak ? 'warn' : 'bad',
  };
}

function backupItem(backup: BackupStatus, now: Date, s: Strings): HealthItem {
  const since = (time: number) => age(Math.max(0, now.getTime() / 1000 - time), s);
  const value = backup.last_fetched === null ? s.backupNever : since(backup.last_fetched);
  const warning = backup.warning === null ? undefined : s.backupWarnings[backup.warning];
  return {
    id: 'backup',
    label: s.healthBackup,
    value,
    detail: warning ?? (backup.last_backup === null ? s.backupPending : s.backupOk(since(backup.last_backup))),
    level: warning ? 'warn' : backup.last_fetched === null ? 'unknown' : 'good',
    alert: warning,
  };
}

/** Rates the readings from the Pi. `elapsed` is the number of seconds since they were fetched. */
export function healthItems(health: Health, backup: BackupStatus | null, elapsed: number, now: Date, s: Strings, lang: string): HealthItem[] {
  const items = [
    recordingItem(health.recording, elapsed, s),
    diskItem(health.disk, s, lang),
    temperatureItem(health.temperature_c, s, lang),
    wifiItem(health.wifi, s),
  ];
  if (backup?.configured) items.push(backupItem(backup, now, s));
  return items;
}
