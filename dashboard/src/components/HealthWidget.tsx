import type { HealthItem } from '../health';
import type { Strings } from '../i18n';
import { Panel } from './Widgets';

/** Disk space, temperature, Wi-Fi signal, last recording and backup of the station. */
export function HealthWidget({ s, items, failed }: { s: Strings; items: HealthItem[] | null; failed: boolean }) {
  return (
    <Panel title={s.health} className="health">
      {failed ? (
        <p className="muted">{s.healthFailed}</p>
      ) : !items ? (
        <p className="muted">{s.loading}</p>
      ) : (
        <ul className="health-list">
          {items.map((item) => (
            <li key={item.id} className={item.level}>
              <span className="health-icon" role="img" aria-label={s.healthLevels[item.level]} title={s.healthLevels[item.level]}>
                {item.level === 'good' ? '✓' : item.level === 'unknown' ? '–' : '!'}
              </span>
              <div className="health-main">
                <div className="row-top">
                  <span>{item.label}</span>
                  <span className="health-value">{item.value}</span>
                </div>
                {item.meter !== undefined && (
                  <div className="meter">
                    <div style={{ width: `${Math.min(100, item.meter)}%` }} />
                  </div>
                )}
                {item.detail && <div className="muted small">{item.detail}</div>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
