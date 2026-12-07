import { useEffect, useRef, useState } from 'react';

// Only one clip plays at a time across the dashboard.
let current: HTMLAudioElement | null = null;

export function ClipButton({ src, playLabel, stopLabel }: { src: string; playLabel: string; stopLabel: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => () => audio.current?.pause(), []);

  const toggle = () => {
    if (!audio.current) {
      audio.current = new Audio(src);
      audio.current.onended = audio.current.onpause = () => setPlaying(false);
    }
    if (playing) {
      audio.current.pause();
      return;
    }
    if (current && current !== audio.current) current.pause();
    current = audio.current;
    audio.current.currentTime = 0;
    audio.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  return (
    <button className="clip" onClick={toggle} title={playing ? stopLabel : playLabel} aria-label={playing ? stopLabel : playLabel}>
      {playing ? '■' : '▶'}
    </button>
  );
}
