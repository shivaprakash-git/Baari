import { useCallback, useEffect, useState } from 'react';
import type { PublicQueue } from '@shared/types';
import { ApiError, getApiClient } from '../api/client';
import { Banner, Button, Card, Screen, Skeleton, StatusPill, Toast } from '../components';
import {
  ChevronRightIcon,
  CopyIcon,
  MonitorIcon,
  PrinterIcon,
  QrIcon,
  ShareIcon,
  SlidersIcon,
} from '../components/icons';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { getOperatorJoinKey } from '../utils/storage';
import { buildAbsoluteJoinUrl, buildJoinPath, isLocalhostUrl } from '../utils/url';

interface QueueHubPageProps {
  queueId: string;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export default function QueueHubPage({
  queueId,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
}: QueueHubPageProps) {
  const { t } = useT();
  const [queue, setQueue] = useState<PublicQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const api = await getApiClient();
      setQueue(await api.getQueue(queueId));
      setNotFound(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [queueId]);

  useEffect(() => {
    void load();
  }, [load]);

  const joinKey = getOperatorJoinKey(queueId);
  const joinPath = buildJoinPath(queueId, joinKey);
  const absoluteJoinUrl = buildAbsoluteJoinUrl(queueId, joinKey);
  const showLocalhostWarn = isLocalhostUrl(absoluteJoinUrl);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(absoluteJoinUrl);
    } catch {
      /* ignore */
    }
    setToastMsg(t('common.copied'));
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: queue?.name ?? t('app.name'),
          url: absoluteJoinUrl,
        });
        return;
      } catch {
        /* fallback to copy */
      }
    }
    await handleCopy();
  };

  if (loading) {
    return (
      <Screen theme={theme} onToggleTheme={onToggleTheme} headerTitle={t('hub.title')} onBack={onBack}>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </Screen>
    );
  }

  if (notFound || !queue) {
    return (
      <Screen
        theme={theme}
        onToggleTheme={onToggleTheme}
        title={t('notFound.title')}
        onBack={onBack}
      >
        <Banner tone="error">{t('notFound.body')}</Banner>
        <Button variant="primary" fullWidth onClick={() => onNavigate('/')}>
          {t('notFound.backHome')}
        </Button>
      </Screen>
    );
  }

  const cards = [
    {
      path: `/q/${queueId}/operator`,
      title: t('hub.operatorCard'),
      desc: t('hub.operatorDesc'),
      icon: <SlidersIcon width={22} height={22} />,
      accent: true,
    },
    {
      path: `/q/${queueId}/poster`,
      title: t('hub.posterCard'),
      desc: t('hub.posterDesc'),
      icon: <PrinterIcon width={22} height={22} />,
    },
    {
      path: `/q/${queueId}/board`,
      title: t('hub.boardCard'),
      desc: t('hub.boardDesc'),
      icon: <MonitorIcon width={22} height={22} />,
    },
  ];

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={t('hub.title')}
      breadcrumb={queue.name}
      onBack={onBack}
      maxWidthClass="max-w-2xl"
    >
      {/* Queue summary header */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-text">{queue.name}</h1>
            <p className="text-xs font-semibold text-text-muted tabular-nums">
              Queue ID: {queue.queueId}
            </p>
          </div>
          <StatusPill
            status={
              queue.status === 'closed'
                ? 'closed'
                : queue.status === 'paused'
                  ? 'paused'
                  : queue.status === 'serving'
                    ? 'your_turn'
                    : 'waiting'
            }
            label={queue.status === 'serving' ? t('common.nowServing') : undefined}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 text-center">
          <div className="rounded-[var(--radius-md)] bg-surface-sunken px-3 py-2.5">
            <p className="text-xs font-semibold text-text-muted uppercase">
              {t('common.nowServing')}
            </p>
            <p className="text-3xl font-extrabold tabular-nums text-text">
              {queue.nowServing > 0 ? queue.nowServing : '—'}
            </p>
          </div>
          <div className="rounded-[var(--radius-md)] bg-surface-sunken px-3 py-2.5">
            <p className="text-xs font-semibold text-text-muted uppercase">
              {t('common.waitingCount')}
            </p>
            <p className="text-3xl font-extrabold tabular-nums text-text">{queue.waitingCount}</p>
          </div>
        </div>
      </Card>

      {showLocalhostWarn ? <Banner tone="warning">{t('common.localhostWarn')}</Banner> : null}

      {/* Main action cards */}
      <div className="grid gap-3">
        {cards.map((c) => (
          <button
            key={c.path}
            type="button"
            onClick={() => onNavigate(c.path)}
            className={[
              'flex min-h-[80px] w-full items-center gap-4 rounded-[var(--radius-lg)] border p-4 text-left transition-all active:scale-[0.99]',
              c.accent
                ? 'border-accent bg-accent-soft hover:brightness-98'
                : 'border-border bg-surface hover:bg-surface-sunken',
            ].join(' ')}
            style={{ boxShadow: 'var(--shadow-card)' }}
          >
            <span
              className={[
                'inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-md)]',
                c.accent ? 'bg-accent text-accent-ink' : 'bg-surface-sunken text-text',
              ].join(' ')}
            >
              {c.icon}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-bold text-text">{c.title}</p>
              <p className="text-sm text-text-muted">{c.desc}</p>
            </div>
            <ChevronRightIcon width={20} height={20} className="shrink-0 text-text-muted" />
          </button>
        ))}
      </div>

      {/* Join link & Share card */}
      <Card className="space-y-3">
        <div className="flex items-center gap-2.5">
          <QrIcon width={20} height={20} className="text-accent" />
          <h2 className="text-base font-bold text-text">{t('hub.joinCard')}</h2>
        </div>
        <p className="break-all rounded-[var(--radius-md)] border border-border bg-surface-sunken px-3 py-2.5 font-mono text-xs text-text">
          {absoluteJoinUrl}
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <Button variant="secondary" onClick={() => onNavigate(joinPath)}>
            {t('hub.openJoin')}
          </Button>
          <Button variant="secondary" onClick={() => void handleCopy()}>
            <CopyIcon width={16} height={16} />
            <span>{t('common.copy')}</span>
          </Button>
          <Button variant="primary" onClick={() => void handleShare()}>
            <ShareIcon width={16} height={16} />
            <span>{t('common.share')}</span>
          </Button>
        </div>
      </Card>

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
