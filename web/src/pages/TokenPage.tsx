import { useCallback, useEffect, useRef, useState } from 'react';
import { CONFIG } from '@shared/config';
import type { DisplayTokenState, TokenView } from '@shared/types';
import { ApiError, getApiClient } from '../api/client';
import {
  Banner,
  Button,
  Card,
  Screen,
  Skeleton,
  StatusPill,
  Toast,
} from '../components';
import { Baari2TokenPanels } from '../components/Baari2TokenPanels';
import { ColdNightSection } from '../components/ColdNightSection';
import { TurnProgress } from '../components/TurnProgress';
import { BellIcon, CheckCircleIcon, InfoIcon, ShareIcon } from '../components/icons';
import { formatMinutesAgo, useOnlineStatus } from '../hooks/useOnlineStatus';
import { useVisibilityPoll } from '../hooks/useVisibilityPoll';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { allowDeviceAlerts, triggerTurnAlert } from '../utils/alert';
import { savePocketPass } from '../utils/pocketPass';
import { loadCachedTokenView, saveCachedTokenView } from '../utils/storage';

interface TokenPageProps {
  tokenId: string;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
  refreshSignal?: number;
}

export default function TokenPage({
  tokenId,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
  refreshSignal = 0,
}: TokenPageProps) {
  const { t } = useT();
  const browserOnline = useOnlineStatus();
  const [view, setView] = useState<TokenView | null>(() => loadCachedTokenView(tokenId));
  const [loading, setLoading] = useState(() => !loadCachedTokenView(tokenId));
  const [apiOffline, setApiOffline] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [alertsAllowed, setAlertsAllowed] = useState(false);
  const [tickKey, setTickKey] = useState(0);

  const prevStateRef = useRef<DisplayTokenState | null>(null);
  const prevServingRef = useRef<number | null>(null);

  const fetchToken = useCallback(async () => {
    try {
      const api = await getApiClient();
      const next = await api.getToken(tokenId);
      setApiOffline(false);
      setNotFound(false);
      setView(next);
      saveCachedTokenView(tokenId, next);

      if (
        prevStateRef.current !== null &&
        prevStateRef.current !== next.displayState &&
        (next.displayState === 'get_ready' || next.displayState === 'your_turn')
      ) {
        triggerTurnAlert(next.displayState === 'your_turn', {
          title:
            next.displayState === 'your_turn'
              ? `${t('app.name')} — #${next.number}`
              : `${t('app.name')} — ${t('status.get_ready')}`,
          body:
            next.displayState === 'your_turn'
              ? t('token.yourTurnBanner')
              : t('token.getReadyBanner'),
        });
      }
      prevStateRef.current = next.displayState;

      if (prevServingRef.current !== null && prevServingRef.current !== next.nowServing) {
        setTickKey((k) => k + 1);
      }
      prevServingRef.current = next.nowServing;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setApiOffline(true);
      }
    } finally {
      setLoading(false);
    }
  }, [tokenId, t]);

  useEffect(() => {
    void fetchToken();
  }, [fetchToken, refreshSignal]);

  useVisibilityPoll(fetchToken, CONFIG.POLL_TOKEN_MS, !notFound);

  useEffect(() => {
    const onMock = () => void fetchToken();
    window.addEventListener('baari:mock-updated', onMock);
    window.addEventListener('storage', onMock);
    return () => {
      window.removeEventListener('baari:mock-updated', onMock);
      window.removeEventListener('storage', onMock);
    };
  }, [fetchToken]);

  const handleAllowAlerts = async () => {
    await allowDeviceAlerts();
    setAlertsAllowed(true);
    triggerTurnAlert(false);
    setToastMsg(t('token.alertsEnabled'));
  };

  const handleShare = async () => {
    const url = window.location.href;
    const text = view
      ? `${t('token.shareTitle')}: #${view.number} — ${view.queue.name}`
      : t('token.shareTitle');
    if (navigator.share) {
      try {
        await navigator.share({ title: t('app.name'), text, url });
        return;
      } catch {
        /* fallback */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* ignore */
    }
    setToastMsg(t('common.copied'));
  };

  if (loading && !view) {
    return (
      <Screen theme={theme} onToggleTheme={onToggleTheme} headerTitle={t('token.label')} onBack={onBack}>
        <Card className="flex flex-col items-center gap-4 py-8">
          <Skeleton className="h-7 w-28 rounded-full" />
          <Skeleton className="h-56 w-56 rounded-full" />
          <Skeleton className="h-5 w-40" />
        </Card>
      </Screen>
    );
  }

  if (notFound || !view) {
    return (
      <Screen
        theme={theme}
        onToggleTheme={onToggleTheme}
        headerTitle={t('token.label')}
        title={t('token.notFoundTitle')}
        onBack={onBack}
      >
        <Banner tone="error">{t('token.notFoundBody')}</Banner>
        <Button variant="primary" fullWidth onClick={() => onNavigate('/')}>
          {t('notFound.backHome')}
        </Button>
      </Screen>
    );
  }

  const displayState = view.displayState;
  const isOffline = !browserOnline || apiOffline;
  const minsAgo = formatMinutesAgo(view.updatedAt);

  // PRD rule: Done (served) shows a thank-you line and nothing else.
  if (displayState === 'served') {
    return (
      <Screen theme={theme} onToggleTheme={onToggleTheme} headerTitle={view.queue.name} onBack={onBack}>
        <Card className="my-auto flex flex-col items-center gap-4 py-12 text-center">
          <StatusPill status="served" />
          <p className="baari-big-number text-text">{view.number}</p>
          <p className="text-lg font-semibold text-text">{t('token.servedThanks')}</p>
        </Card>
      </Screen>
    );
  }

  const stateBannerMap: Record<
    Exclude<DisplayTokenState, 'served'>,
    { tone: 'info' | 'warning' | 'error' | 'success'; text: string }
  > = {
    waiting: { tone: 'info', text: t('token.waitingBanner') },
    get_ready: { tone: 'warning', text: t('token.getReadyBanner') },
    your_turn: { tone: 'success', text: t('token.yourTurnBanner') },
    missed: { tone: 'error', text: t('token.missedBanner') },
    paused: { tone: 'warning', text: t('token.pausedBanner') },
    closed: { tone: 'error', text: t('token.closedBanner') },
  };
  const bannerInfo = stateBannerMap[displayState];

  const heroBorderColor =
    displayState === 'your_turn'
      ? 'var(--status-your-turn-border)'
      : displayState === 'get_ready'
        ? 'var(--status-get-ready-border)'
        : displayState === 'missed'
          ? 'var(--status-missed-border)'
          : 'var(--color-border)';

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={`#${view.number}`}
      breadcrumb={view.queue.name}
      onBack={onBack}
      maxWidthClass="max-w-lg"
    >
      {isOffline ? (
        <Banner tone="offline" actionLabel={t('common.retry')} onAction={() => void fetchToken()}>
          {t('common.offlinePrefix')} (
          {minsAgo === 0 ? t('common.justNow') : `${minsAgo} ${t('common.minAgo')}`}).
        </Banner>
      ) : null}

      <div className="text-center">
        <p className="text-base font-bold text-text">{view.queue.name}</p>
        {view.name ? <p className="text-xs font-medium text-text-muted">{view.name}</p> : null}
      </div>

      {/* Hero token number card */}
      <Card
        key={displayState}
        className="baari-state-in flex flex-col items-center gap-4 py-6 text-center"
        style={{
          borderWidth: heroBorderColor === 'var(--color-border)' ? '1px' : '2px',
          borderColor: heroBorderColor,
        }}
      >
        <div aria-live="polite" aria-atomic="true">
          <StatusPill status={displayState} />
        </div>

        <TurnProgress
          progress={view.progress}
          state={displayState}
          peopleAhead={view.peopleAhead}
          tokenNumber={view.number}
        />

        {/* Tidy info rows */}
        <div className="w-full divide-y divide-border rounded-[var(--radius-md)] border border-border bg-surface-sunken text-left">
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-sm font-medium text-text-muted">{t('common.nowServing')}</span>
            <span key={tickKey} className="baari-tick text-lg font-extrabold tabular-nums text-text">
              {view.nowServing > 0 ? `#${view.nowServing}` : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-sm font-medium text-text-muted">{t('token.positionLabel')}</span>
            <span className="text-lg font-extrabold tabular-nums text-text">
              {displayState === 'your_turn'
                ? '0'
                : displayState === 'missed' || displayState === 'closed'
                  ? '—'
                  : view.peopleAhead}
            </span>
          </div>

          {displayState === 'waiting' || displayState === 'get_ready' || displayState === 'paused' ? (
            view.estimateUnavailableReason ? (
              <div className="px-4 py-2.5">
                <p className="text-sm font-bold text-text">{t('token.estimateUnavailable')}</p>
                <p className="text-xs text-text-muted">
                  {view.estimateUnavailableReason === 'paused'
                    ? t('token.estHiddenPaused')
                    : t('token.estHiddenStale')}
                </p>
              </div>
            ) : (
              <>
                {view.estimatedLabel ? (
                  <div className="flex items-center justify-between px-4 py-2.5">
                    <span className="text-sm font-medium text-text-muted">
                      {t('token.estimatedLabel')}
                    </span>
                    <span className="text-sm font-bold text-text">{view.estimatedLabel}</span>
                  </div>
                ) : null}
                {view.beBackByLabel ? (
                  <div className="flex items-center justify-between bg-accent-soft px-4 py-2.5">
                    <span className="text-sm font-semibold text-accent-soft-ink">
                      {t('token.beBackByLabel')}
                    </span>
                    <span className="text-sm font-extrabold tabular-nums text-accent-soft-ink">
                      {view.beBackByLabel}
                    </span>
                  </div>
                ) : null}
              </>
            )
          ) : null}
        </div>
      </Card>

      <Banner tone={bannerInfo.tone}>{bannerInfo.text}</Banner>

      {/* Always-works alert unlock step */}
      {displayState === 'waiting' || displayState === 'get_ready' ? (
        alertsAllowed ? (
          <Card padded={false} className="flex items-center gap-2.5 p-3.5 text-sm font-semibold text-text">
            <CheckCircleIcon width={18} height={18} className="shrink-0 text-accent" />
            <span>{t('token.alertsEnabled')}</span>
          </Card>
        ) : (
          <Card className="space-y-3 border-accent/40 bg-accent-soft">
            <div className="flex items-start gap-2.5">
              <BellIcon width={20} height={20} className="mt-0.5 shrink-0 text-accent-soft-ink" />
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-accent-soft-ink">{t('token.allowAlertsTitle')}</p>
                <p className="text-xs text-accent-soft-ink">{t('token.allowAlertsBody')}</p>
              </div>
            </div>
            <Button variant="primary" fullWidth onClick={() => void handleAllowAlerts()}>
              <BellIcon width={18} height={18} />
              <span>{t('token.allowAlertsCta')}</span>
            </Button>
          </Card>
        )
      ) : null}

      {/* Kind guidance if no phone number was supplied */}
      {!view.hasPhone && (displayState === 'waiting' || displayState === 'get_ready' || displayState === 'paused') ? (
        <div className="flex items-start gap-2 rounded-[var(--radius-md)] border border-border bg-surface px-3.5 py-3 text-xs font-medium text-text-muted">
          <InfoIcon width={16} height={16} className="mt-0.5 shrink-0 text-text-muted" />
          <span>{t('token.noPhoneNote')}</span>
        </div>
      ) : null}

      <Baari2TokenPanels
        view={view}
        onRefresh={() => void fetchToken()}
        onToast={(msg) => setToastMsg(msg)}
      />

      <ColdNightSection
        coldNight={view.queue.coldNight}
        coldLowC={view.queue.coldLowC}
        places={view.queue.places}
        showPlaces={!view.availableWaitSpots || view.availableWaitSpots.length === 0}
      />

      <Button
        variant="secondary"
        fullWidth
        onClick={async () => {
          await savePocketPass({
            hospitalName: view.queue.name,
              tokenId: view.tokenId,
            tokenNumber: view.number,
            lastQueueStatus: view.queue.status,
            lastNowServing: view.nowServing,
            lastPeopleAhead: view.peopleAhead,
          });
          setToastMsg('Saved to Offline Pocket Pass');
        }}
      >
        <span>Save to Offline Pocket Pass</span>
      </Button>

      <Button variant="secondary" fullWidth onClick={() => void handleShare()}>
        <ShareIcon width={18} height={18} />
        <span>{t('common.share')}</span>
      </Button>

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
