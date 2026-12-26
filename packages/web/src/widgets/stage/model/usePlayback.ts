import { useEffect } from 'react';
import { useExplore } from '@/features/explore';

const PLAY_TIME = 7000;

/** Moves the time from the base to the head while it is playing. */
export function usePlayback(): void {
  const isPlaying = useExplore((state) => state.isPlaying);
  useEffect(() => {
    if (!isPlaying) return undefined;
    const start = performance.now();
    let request = 0;
    const tick = (now: number): void => {
      const time = Math.min(1, Math.max(0, (now - start) / PLAY_TIME));
      useExplore.setState({ time, isPlaying: time < 1 });
      if (time < 1) request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [isPlaying]);
}
