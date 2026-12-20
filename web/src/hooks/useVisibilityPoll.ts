import { useEffect, useRef } from 'react';

/**
 * Polls `callback` at `intervalMs` while tab is visible.
 * Pauses automatically when hidden and refreshes immediately on focus/online.
 */
export function useVisibilityPoll(
  callback: () => void | Promise<void>,
  intervalMs: number,
  enabled = true
): void {
  const cbRef = useRef(callback);
  cbRef.current = callback;

  useEffect(() => {
    if (!enabled) return undefined;

    let timer: number | undefined;

    const tick = () => {
      if (document.visibilityState === 'visible') {
        void cbRef.current();
      }
    };

    const start = () => {
      stop();
      timer = window.setInterval(tick, intervalMs);
    };

    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void cbRef.current();
        start();
      } else {
        stop();
      }
    };

    const onFocusOrOnline = () => {
      void cbRef.current();
    };

    start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    };
  }, [intervalMs, enabled]);
}
