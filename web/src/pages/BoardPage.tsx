import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { CONFIG } from '@shared/config';
import type { PublicQueue } from '@shared/types';
import { getApiClient } from '../api/client';
import { Banner, LanguageToggle, Skeleton } from '../components';
import { ArrowLeftIcon, BrandMarkIcon } from '../components/icons';
import { useVisibilityPoll } from '../hooks/useVisibilityPoll';
import { useWakeLock } from '../hooks/useWakeLock';
import { useT } from '../i18n/useT';
import { getOperatorJoinKey } from '../utils/storage';
import { buildAbsoluteJoinUrl } from '../utils/url';

const QrCodeBox = lazy(() => import('../components/QrCodeBox'));

interface BoardPageProps {
  queueId: string;
  onBack: () => void;
}

export default function BoardPage({ queueId, onBack }: BoardPageProps) {
  const { t } = useT();
  const [queue, setQueue] = useState<PublicQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tickKey, setTickKey] = useState(0);
  const prevServing = useRef<number | null>(null);

  useWakeLock(true);

  const load = useCallback(async () => {
    try {
      const api = await getApiClient();
      const q = await api.getQueue(queueId);
      setQueue(q);
      setError(null);
      if (prevServing.current !== null && prevServing.current !== q.nowServing) {
        setTickKey((k) => k + 1);
      }
      prevServing.current = q.nowServing;
    } catch {
      setError(t('notFound.body'));
    }
  }, [queueId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useVisibilityPoll(load, CONFIG.POLL_OPERATOR_MS, true);

  useEffect(() => {
    const onMock = () => void load();
    window.addEventListener('baari:mock-updated', onMock);
    window.addEventListener('storage', onMock);
    return () => {
      window.removeEventListener('baari:mock-updated', onMock);
      window.removeEventListener('storage', onMock);
    };
  }, [load]);

  const joinKey = getOperatorJoinKey(queueId) ?? (queueId === 'DEMO26' ? 'warm2026' : null);
  const fullJoinUrl = buildAbsoluteJoinUrl(queueId, joinKey);

  const enterFullscreen = () => {
    if (document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  };

  return (
    <div
      data-theme="dark"
      className="dark flex min-h-[100svh] flex-col bg-[#0B1220] text-[#F1F5F9]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] bg-[#111A2E] px-3 py-2 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('common.back')}
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[#F1F5F9] hover:bg-[#1E293B]"
          >
            <ArrowLeftIcon width={20} height={20} />
          </button>
          <BrandMarkIcon width={28} height={28} />
          <p className="truncate text-base font-bold leading-tight sm:text-lg">
            {queue?.name ?? t('app.name')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <button
            type="button"
            onClick={enterFullscreen}
            className="hidden min-h-[48px] rounded-[var(--radius-pill)] border border-[#334155] px-4 text-sm font-semibold text-[#F1F5F9] hover:bg-[#1E293B] sm:inline-flex sm:items-center"
          >
            {t('board.fullscreen')}
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-8 px-6 py-8 md:flex-row md:justify-between">
        {error ? (
          <Banner tone="error">{error}</Banner>
        ) : !queue ? (
          <Skeleton className="h-64 w-64 rounded-3xl" />
        ) : (
          <>
            <div className="flex flex-1 flex-col items-center text-center md:items-start md:text-left">
              <p className="text-xl font-bold tracking-widest text-[#2DD4BF] uppercase sm:text-2xl">
                {t('common.nowServing')}
              </p>
              <div
                key={tickKey}
                className="baari-tick font-extrabold tabular-nums leading-none text-[#F1F5F9]"
                style={{ fontSize: 'clamp(6.5rem, 26vw, 17rem)', letterSpacing: '-0.04em' }}
                aria-live="polite"
              >
                {queue.nowServing > 0 ? queue.nowServing : '—'}
              </div>
              {queue.status === 'paused' ? (
                <p className="mt-4 rounded-[var(--radius-pill)] border border-[#FBBF24] bg-[#2D2108] px-5 py-2 text-lg font-bold text-[#FDE68A]">
                  {t('board.pausedOverlay')}
                </p>
              ) : queue.status === 'closed' ? (
                <p className="mt-4 rounded-[var(--radius-pill)] border border-[#64748B] bg-[#1E293B] px-5 py-2 text-lg font-bold text-[#E2E8F0]">
                  {t('board.closedOverlay')}
                </p>
              ) : queue.nowServing === 0 ? (
                <p className="mt-4 text-lg font-semibold text-[#94A3B8]">{t('board.notStarted')}</p>
              ) : (
                <p className="mt-4 text-xl font-semibold text-[#94A3B8]">
                  {t('board.waitingLabel')}:{' '}
                  <strong className="tabular-nums text-[#F1F5F9]">{queue.waitingCount}</strong>
                </p>
              )}
            </div>

            <div className="flex flex-col items-center gap-3 rounded-[var(--radius-xl)] border border-[#1E293B] bg-[#111A2E] p-6">
              <Suspense fallback={<Skeleton className="h-[240px] w-[240px]" />}>
                <QrCodeBox value={fullJoinUrl} size={240} label={t('board.scanToJoin')} />
              </Suspense>
              <p className="max-w-[240px] text-center text-base font-bold text-[#F1F5F9]">
                {t('board.scanToJoin')}
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
