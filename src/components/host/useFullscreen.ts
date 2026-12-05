import { useCallback, useEffect, useRef, useState } from 'react';

/** Fullscreen for one element: the flag follows the browser, and a refused request is reported, never thrown. */
export function useFullscreen() {
  const screen = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  useEffect(() => {
    const element = screen.current;
    const update = () => setIsFullscreen(document.fullscreenElement === element);
    document.addEventListener('fullscreenchange', update);
    return () => { document.removeEventListener('fullscreenchange', update); if (document.fullscreenElement === element) void document.exitFullscreen?.().catch(() => {}); };
  }, []);
  const toggleFullscreen = useCallback(() => {
    setFullscreenError(false);
    const request = document.fullscreenElement === screen.current
      ? document.exitFullscreen?.() : screen.current?.requestFullscreen?.();
    if (request) void request.catch(() => setFullscreenError(true));
    else setFullscreenError(true);
  }, []);
  return { screen, isFullscreen, fullscreenError, toggleFullscreen };
}
