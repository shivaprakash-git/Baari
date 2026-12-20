import { Suspense, lazy, useEffect, useState } from 'react';
import type { PublicQueue } from '@shared/types';
import { getApiClient } from '../api/client';
import { Banner, BilingualLine, Button, Card, Screen, Skeleton, Toast } from '../components';
import { CopyIcon, PrinterIcon, ShareIcon } from '../components/icons';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { getOperatorJoinKey } from '../utils/storage';
import { buildAbsoluteJoinUrl, buildJoinPath, isLocalhostUrl } from '../utils/url';

const QrCodeBox = lazy(() => import('../components/QrCodeBox'));

interface PosterPageProps {
  queueId: string;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export default function PosterPage({
  queueId,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
}: PosterPageProps) {
  const { t } = useT();
  const [queue, setQueue] = useState<PublicQueue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const api = await getApiClient();
        setQueue(await api.getQueue(queueId));
      } catch {
        setError(t('notFound.body'));
      }
    })();
  }, [queueId, t]);

  const joinKey = getOperatorJoinKey(queueId) ?? (queueId === 'DEMO26' ? 'warm2026' : null);
  const joinPath = buildJoinPath(queueId, joinKey);
  const fullJoinUrl = buildAbsoluteJoinUrl(queueId, joinKey);
  const showLocalhostWarn = isLocalhostUrl(fullJoinUrl);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullJoinUrl);
    } catch {
      /* ignore */
    }
    setToastMsg(t('common.copied'));
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: queue?.name ?? t('app.name'), url: fullJoinUrl });
        return;
      } catch {
        /* fallback */
      }
    }
    await handleCopy();
  };

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={t('poster.title')}
      breadcrumb={queue?.name}
      onBack={onBack}
      maxWidthClass="max-w-2xl"
    >
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-text">{t('poster.title')}</h1>
          <p className="text-sm text-text-muted">{t('poster.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => onNavigate(joinPath)}>
            {t('poster.openJoin')}
          </Button>
          <Button variant="primary" onClick={() => window.print()}>
            <PrinterIcon width={18} height={18} />
            <span>{t('poster.printCta')}</span>
          </Button>
        </div>
      </div>

      {showLocalhostWarn ? (
        <div className="no-print">
          <Banner tone="warning">{t('common.localhostWarn')}</Banner>
        </div>
      ) : null}

      {error ? <Banner tone="error">{error}</Banner> : null}

      <Card
        className="baari-poster-sheet space-y-6 border-2 p-6 text-center sm:p-10"
        style={{ backgroundColor: '#FFFFFF', borderColor: '#0F172A', color: '#0F172A' }}
      >
        <div className="space-y-1">
          <p className="text-xs font-extrabold tracking-[0.22em] text-[#0F766E] uppercase">
            BAARI · बारी
          </p>
          <h2 className="text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
            {queue?.name ?? t('common.loading')}
          </h2>
        </div>

        <BilingualLine
          en="Hold your place in line without standing in it."
          hi="लाइन में खड़े हुए बिना अपनी जगह पक्की करें।"
          className="text-lg font-bold text-[#0F172A]"
          mutedClassName="text-[#334155]"
        />

        <div className="flex flex-col items-center gap-3 py-1">
          <Suspense fallback={<Skeleton className="h-[280px] w-[280px]" />}>
            <QrCodeBox
              value={fullJoinUrl}
              size={280}
              label={`QR code for ${queue?.name ?? queueId}`}
            />
          </Suspense>
          <p className="text-sm font-bold text-[#0F172A]">{t('poster.scanHint')}</p>
          <p className="text-xs font-semibold text-[#334155]">{t('poster.noApp')}</p>
          <p
            data-testid="poster-join-url"
            className="max-w-md break-all rounded-[var(--radius-sm)] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-[#0F172A]"
          >
            {fullJoinUrl}
          </p>
          <div className="no-print flex flex-wrap justify-center gap-2 pt-1">
            <Button variant="secondary" onClick={() => void handleCopy()}>
              <CopyIcon width={16} height={16} />
              <span>{t('common.copy')}</span>
            </Button>
            <Button variant="secondary" onClick={() => void handleShare()}>
              <ShareIcon width={16} height={16} />
              <span>{t('common.share')}</span>
            </Button>
          </div>
        </div>

        <ol className="mx-auto max-w-md space-y-3 border-t-2 border-[#0F172A] pt-5 text-left">
          <li className="flex gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#0F172A] text-base font-extrabold text-[#0F172A]">
              1
            </span>
            <BilingualLine
              en="Scan this QR code with your phone camera."
              hi="अपने फोन के कैमरे से यह QR कोड स्कैन करें।"
              className="font-semibold text-[#0F172A]"
              mutedClassName="text-[#334155]"
            />
          </li>
          <li className="flex gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#0F172A] text-base font-extrabold text-[#0F172A]">
              2
            </span>
            <BilingualLine
              en="Tap “Take a number” — no app install needed."
              hi="“नंबर लें” दबाएं — कोई ऐप डाउनलोड नहीं करना।"
              className="font-semibold text-[#0F172A]"
              mutedClassName="text-[#334155]"
            />
          </li>
          <li className="flex gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#0F172A] text-base font-extrabold text-[#0F172A]">
              3
            </span>
            <BilingualLine
              en="Wait indoors. Come back when your phone alerts you."
              hi="अंदर इंतज़ार करें। अलर्ट आने पर गेट पर आएं।"
              className="font-semibold text-[#0F172A]"
              mutedClassName="text-[#334155]"
            />
          </li>
        </ol>
      </Card>

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
