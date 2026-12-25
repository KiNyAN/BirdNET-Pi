import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../api';
import { dayMonth, localDateString } from '../format';
import { useOverlayClose } from '../hooks';
import type { Lang, Strings } from '../i18n';
import type { Calendar, CalendarRow } from '../types';

type Sort = 'days' | 'first' | 'name';

interface Props {
  api: Api;
  s: Strings;
  lang: Lang;
  minConfidence: number;
  /** Bumped after a deletion so the calendar is fetched again. */
  dataVersion: number;
  /** True while a species' sheet is open on top of this one. */
  childOpen: boolean;
  onSelect: (row: CalendarRow) => void;
  onClose: () => void;
}

/** Colour step 0-4 for the share of the week's recorded days on which the species was heard. */
const step = (days: number, recorded: number) => (days === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((days / recorded) * 4))));

const addDays = (date: string, n: number) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + n);

/** One row per species and one column per ISO week; colour shows how often the species was heard. */
export function CalendarSheet({ api, s, lang, minConfidence, dataVersion, childOpen, onSelect, onClose }: Props) {
  const [year, setYear] = useState<number | undefined>(undefined); // undefined = this year
  const [sort, setSort] = useState<Sort>('days');
  const [data, setData] = useState<Calendar | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cell, setCell] = useState<{ row: number; week: number } | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .calendar(year, minConfidence)
      .then((res) => {
        if (cancelled) return;
        setCell(null);
        setData(res);
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [api, year, minConfidence, dataVersion]);

  const close = useOverlayClose('calendar', childOpen, onClose);

  const rows = useMemo(() => {
    const collator = new Intl.Collator(lang, { sensitivity: 'base' });
    const byName = (a: CalendarRow, b: CalendarRow) => collator.compare(a.common_name, b.common_name);
    return [...(data?.species ?? [])].sort((a, b) => {
      if (sort === 'days') return b.days - a.days || b.count - a.count || byName(a, b);
      if (sort === 'first') return a.first.localeCompare(b.first) || byName(a, b);
      return byName(a, b);
    });
  }, [data, sort, lang]);

  // On a narrow screen, start at the latest weeks with data.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !data) return;
    const last = data.weeks.reduce((found, w, i) => (w.recorded_days > 0 ? i : found), 0);
    const column = el.querySelector<HTMLElement>(`thead [data-week="${last}"]`);
    if (column) el.scrollLeft = column.offsetLeft + column.offsetWidth + 16 - el.clientWidth;
  }, [data]);

  const pick = useCallback((e: React.SyntheticEvent) => {
    const td = (e.target as HTMLElement).closest<HTMLElement>('td[data-cell]');
    if (!td) return;
    const [row, week] = td.dataset.cell!.split(',').map(Number);
    setCell((c) => (c?.row === row && c.week === week ? c : { row, week }));
  }, []);

  const readout = () => {
    const row = cell && rows[cell.row];
    const week = cell && data?.weeks[cell.week];
    if (!row || !week || !data) return <span className="muted">{s.calendarHint}</span>;
    const label = `${s.week(week.week)} (${dayMonth(addDays(week.start, 0), lang)} – ${dayMonth(addDays(week.start, 6), lang)})`;
    const days = row.week_days[cell.week];
    return (
      <>
        <b>{row.common_name}</b> · {label}:{' '}
        {week.start > data.today
          ? s.weekFuture
          : week.recorded_days === 0
            ? s.weekNoData
            : days === 0
              ? s.weekSilent(week.recorded_days)
              : s.weekHeard(days, week.recorded_days, row.week_counts[cell.week])}
      </>
    );
  };

  const shownYear = data?.year;
  const years = data ? [...new Set([...data.years, data.year])].sort((a, b) => b - a) : [];

  return (
    <div className="sheet-backdrop" onClick={close}>
      <div className="sheet calendar" role="dialog" aria-modal="true" aria-label={s.calendarTitle} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <div className="sheet-title">
            <h2>
              {s.calendarTitle} {shownYear}
            </h2>
            <div className="sheet-stats muted small">{s.calendarIntro}</div>
          </div>
          <button className="sheet-close" onClick={close} aria-label={s.close} title={s.close}>
            ✕
          </button>
        </header>
        <div className="sheet-controls">
          {years.length > 1 && (
            <select value={shownYear} onChange={(e) => setYear(Number(e.target.value))} aria-label={s.year}>
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          )}
          <select
            value={sort}
            onChange={(e) => {
              setCell(null);
              setSort(e.target.value as Sort);
            }}
            aria-label="sort"
          >
            <option value="days">{s.sortDays}</option>
            <option value="first">{s.sortFirstHeard}</option>
            <option value="name">{s.sortName}</option>
          </select>
          <div className="calendar-legend muted small">
            <span>
              <i className="s0" /> {s.legendSilent}
            </span>
            <span>
              <i className="s1" />
              <i className="s2" />
              <i className="s3" />
              <i className="s4" /> {s.legendHeard}
            </span>
            <span>
              <i className="hole" /> {s.legendHole}
            </span>
          </div>
        </div>
        {error && <p className="banner">{error}</p>}
        {!data && !error && <p className="muted calendar-message">{s.loading}</p>}
        {data && !rows.length && <p className="muted calendar-message">{s.noDataPeriod}</p>}
        {data && rows.length > 0 && (
          <>
            <div className="calendar-readout" aria-live="polite">
              {readout()}
            </div>
            <div className="calendar-scroll" ref={scroller} onPointerOver={pick} onClick={pick}>
              <CalendarTable data={data} rows={rows} s={s} lang={lang} onSelect={onSelect} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Memoised: with a row per species and 53 weeks it should not re-render when the pointer moves. */
const CalendarTable = memo(function CalendarTable({ data, rows, s, lang, onSelect }: { data: Calendar; rows: CalendarRow[]; s: Strings; lang: Lang; onSelect: (row: CalendarRow) => void }) {
  // A week belongs to the month holding its Thursday, like it belongs to the ISO year.
  const months: { name: string; span: number }[] = [];
  let previous = -1;
  for (const w of data.weeks) {
    const thursday = addDays(w.start, 3);
    if (thursday.getMonth() !== previous) months.push({ name: thursday.toLocaleDateString(lang, { month: 'short' }).replace('.', ''), span: 0 });
    previous = thursday.getMonth();
    months[months.length - 1].span++;
  }
  return (
    <table>
      <thead>
        <tr className="months">
          <th className="corner" />
          {months.map((m, i) => (
            <th key={i} colSpan={m.span} scope="colgroup">
              {m.name}
            </th>
          ))}
        </tr>
        <tr className="weeks">
          <th className="corner muted" scope="col">
            {s.weekColumn}
          </th>
          {data.weeks.map((w, i) => (
            <th key={w.week} data-week={i} scope="col" className={w.start <= data.today && data.today <= localDateString(addDays(w.start, 6)) ? 'now' : ''} aria-label={s.week(w.week)}>
              {w.week % 4 === 1 ? w.week : ''}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, row) => (
          <tr key={r.scientific_name}>
            <th scope="row">
              <button onClick={() => onSelect(r)} title={s.openRhythm(r.common_name)}>
                {r.common_name}
                <span className="muted">{s.firstLast(dayMonth(addDays(r.first, 0), lang), dayMonth(addDays(r.last, 0), lang))}</span>
              </button>
            </th>
            {data.weeks.map((w, i) => {
              const future = w.start > data.today;
              const hole = !future && w.recorded_days === 0;
              return (
                <td key={w.week} data-cell={`${row},${i}`}>
                  <i className={future ? 'future' : hole ? 'hole' : `s${step(r.week_days[i], w.recorded_days)}`}>
                    {!future && !hole && <span className="sr-only">{`${r.week_days[i]}/${w.recorded_days}`}</span>}
                  </i>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
});
