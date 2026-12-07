import type { Api } from '../api';
import { useBirdImage } from '../hooks';

export function BirdImage({ api, sci, enabled, className }: { api: Api; sci: string; enabled: boolean; className?: string }) {
  const url = useBirdImage(api, sci, enabled);
  if (!enabled) return null;
  return url ? (
    <img className={className} src={url} alt={sci} loading="lazy" />
  ) : (
    <div className={`${className ?? ''} placeholder`} aria-hidden="true">
      🐦
    </div>
  );
}
