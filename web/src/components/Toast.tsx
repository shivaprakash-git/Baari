import { useEffect } from 'react';
import { CheckCircleIcon } from './icons';

export interface ToastProps {
  message: string | null;
  onDismiss: () => void;
  durationMs?: number;
}

export function Toast({ message, onDismiss, durationMs = 2800 }: ToastProps) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss, durationMs]);

  if (!message) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto inline-flex min-h-[48px] max-w-md items-center gap-2.5 rounded-[var(--radius-pill)] bg-text px-5 py-3 text-sm font-semibold text-bg"
        style={{ boxShadow: 'var(--shadow-toast)' }}
      >
        <CheckCircleIcon width={18} height={18} className="shrink-0 text-accent" />
        <span>{message}</span>
      </div>
    </div>
  );
}
