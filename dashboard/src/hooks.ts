import { useEffect, useRef, useState } from 'react';
import type { Api } from './api';

/** Calls `load` now and every `seconds`, keeping the last good value if a later call fails. */
export function usePolling<T>(load: () => Promise<T>, seconds: number, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let cancelled = false;
    const run = () =>
      loadRef
        .current()
        .then((value) => {
          if (cancelled) return;
          setData(value);
          setError(null);
          setUpdatedAt(new Date());
        })
        .catch((e: unknown) => {
          if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        });
    run();
    const id = window.setInterval(run, seconds * 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds, ...deps]);

  return { data, error, updatedAt };
}

const imageCache = new Map<string, Promise<string | null>>();

export function useBirdImage(api: Api, scientificName: string | undefined, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!enabled || !scientificName) return;
    let cancelled = false;
    if (!imageCache.has(scientificName)) imageCache.set(scientificName, api.imageUrl(scientificName));
    imageCache.get(scientificName)!.then((u) => !cancelled && setUrl(u));
    return () => {
      cancelled = true;
    };
  }, [api, scientificName, enabled]);
  return url;
}

export function useNow(intervalMs = 15000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
