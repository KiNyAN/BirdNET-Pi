import { useEffect, useRef } from 'react';

// sox draws the plot 800 px wide. With axes the image is 944 px wide, with the plot starting
// 58 px in; with RAW_SPECTROGRAM=1 the image is only the plot.
const PLOT_WIDTH = 800;
const AXIS_LEFT = 58;

interface Props {
  src: string;
  /** The audio element while it plays this clip, otherwise null. */
  audio: HTMLAudioElement | null;
  onClick: () => void;
}

/** Spectrogram thumbnail of a clip, with a line that follows the playback position. */
export function ClipSpectrogram({ src, audio, onClick }: Props) {
  const box = useRef<HTMLDivElement | null>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const line = useRef<HTMLDivElement | null>(null);

  // Move the line directly instead of through state, so the list isn't re-rendered every frame.
  useEffect(() => {
    if (!audio) return;
    let frame = 0;
    const move = () => {
      frame = requestAnimationFrame(move);
      const width = img.current?.naturalWidth;
      if (!line.current || !width) return;
      // The duration is NaN until the clip's metadata has loaded.
      const progress = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(1, audio.currentTime / audio.duration) : 0;
      const start = width > PLOT_WIDTH ? AXIS_LEFT : 0;
      // The thumbnail is wider in shape than the image, so object-fit only crops top and bottom.
      line.current.style.left = `${((start + progress * Math.min(PLOT_WIDTH, width)) / width) * 100}%`;
      line.current.style.visibility = 'visible';
    };
    move();
    return () => cancelAnimationFrame(frame);
  }, [audio]);

  return (
    <div className="clip-spec" ref={box} onClick={onClick}>
      <img className="rec-spec" ref={img} src={src} alt="" loading="lazy" onError={() => box.current && (box.current.style.display = 'none')} />
      {audio && <div className="playhead" ref={line} />}
    </div>
  );
}
