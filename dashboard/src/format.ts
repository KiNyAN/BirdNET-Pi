import type { Strings } from './i18n';

export function localDateString(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function timeAgo(date: string, time: string, now: Date, s: Strings): string {
  const then = new Date(`${date}T${time}`);
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (Number.isNaN(minutes)) return time;
  if (minutes < 1) return s.agoNow;
  if (minutes < 60) return s.agoMin(minutes);
  if (minutes < 24 * 60) return s.agoHour(Math.floor(minutes / 60));
  return `${date} ${time.slice(0, 5)}`;
}

export const pct = (c: number) => `${Math.round(c * 100)}%`;

/** One decimal, so records close to 100% can be told apart. */
export const pctPrecise = (c: number, lang: string) => `${(c * 100).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** "24. dec." */
export const dayMonth = (d: Date, lang: string) => d.toLocaleDateString(lang === 'da' ? 'da-DK' : 'en-GB', { day: 'numeric', month: 'short' });

/** "december 2026" for "2026-12". */
export const monthName = (month: string, lang: string) =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1).toLocaleDateString(lang === 'da' ? 'da-DK' : 'en-GB', { month: 'long', year: 'numeric' });
