import { useEffect, useRef, useState } from 'react';

// xeno-canto's thumbnail shows the first 10 seconds. Its large image shows the whole recording
// (at most the first two minutes) at 250 px per second.
const PAGE_SECONDS = 10;
const PAGE_WIDTH = 250 * PAGE_SECONDS;

interface Props {
  src: string;
  fullSrc: string | null;
  /** The audio element while it plays this recording, otherwise null. */
  audio: HTMLAudioElement | null;
  onClick: () => void;
}

/**
 * Spectrogram of a xeno-canto recording with a line that follows the playback. The large image
 * is only fetched when the recording is played, and turns the page every 10 seconds.
 */
export function ReferenceSpectrogram({ src, fullSrc, audio, onClick }: Props) {
  const line = useRef<HTMLDivElement | null>(null);
  const full = useRef<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);

  // Move the line directly instead of through state, so the list isn't re-rendered every frame.
  useEffect(() => {
    if (!audio) return;
    let frame = 0;
    const move = () => {
      frame = requestAnimationFrame(move);
      if (!line.current) return;
      const time = audio.currentTime;
      const width = full.current?.complete ? full.current.naturalWidth : 0;
      const page = width ? Math.floor(time / PAGE_SECONDS) : 0;
      if (full.current && width) {
        full.current.style.width = `${(width / PAGE_WIDTH) * 100}%`;
        full.current.style.marginLeft = `${-page * 100}%`;
        full.current.parentElement!.style.visibility = 'visible';
      }
      const x = time / PAGE_SECONDS - page;
      line.current.style.left = `${x * 100}%`;
      // Past the end of the image there is nothing to point at.
      line.current.style.visibility = width ? (time * (PAGE_WIDTH / PAGE_SECONDS) <= width + 250 ? 'visible' : 'hidden') : x <= 1 ? 'visible' : 'hidden';
    };
    move();
    return () => cancelAnimationFrame(frame);
  }, [audio]);

  if (failed) return null;
  return (
    <div className="clip-spec" onClick={onClick}>
      <img className="rec-spec" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      {audio && fullSrc && (
        <div className="full-spec" style={{ visibility: 'hidden' }}>
          <img ref={full} src={fullSrc} alt="" />
        </div>
      )}
      {audio && <div className="playhead" ref={line} />}
    </div>
  );
}
