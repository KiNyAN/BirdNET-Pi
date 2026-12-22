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

/**
 * Close behaviour for a full-screen list that a species sheet can open on top of: Escape, the
 * back gesture and locked page scroll. Returns the function that closes the list. The species
 * sheet pushes its own history entry; going back from it lands on ours again, so only close
 * when ours is gone.
 */
export function useOverlayClose(key: string, childOpen: boolean, onClose: () => void) {
  useEffect(() => {
    const onPop = () => {
      const state = window.history.state;
      if (state?.[key] !== true && !state?.speciesSheet) onClose();
    };
    if (window.history.state?.[key] !== true) window.history.pushState({ [key]: true }, '');
    window.addEventListener('popstate', onPop);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('popstate', onPop);
      document.body.style.overflow = overflow;
    };
  }, [key, onClose]);

  const close = () => {
    if (window.history.state?.[key] === true) window.history.back();
    else onClose();
  };

  useEffect(() => {
    if (childOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return close;
}

/** True once the element has stayed in view for a moment, so fast scrolling loads nothing. */
export function useSeen<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !ref.current) return;
    let timer = 0;
    const obs = new IntersectionObserver((entries) => {
      window.clearTimeout(timer);
      if (entries[entries.length - 1].isIntersecting) timer = window.setTimeout(() => setSeen(true), 250);
    });
    obs.observe(ref.current);
    return () => {
      window.clearTimeout(timer);
      obs.disconnect();
    };
  }, [seen]);
  return [ref, seen] as const;
}
