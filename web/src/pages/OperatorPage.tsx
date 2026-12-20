import { useCallback, useEffect, useRef, useState } from 'react';
import { CALL_NEXT_LOCK_MS, CONFIG } from '@shared/config';
import { normalizeIndianPhone } from '@shared/logic/index';
import type {
  AlertDeliveryStatus,
  OperatorQueue,
  OperatorTokenRow,
  PauseReason,
  PublicWaitSpot,
  ShiftHandoverSummary,
  WaitSpotStatus,
} from '@shared/types';
import { ApiError, getApiClient } from '../api/client';
import {
  Banner,
  BilingualLine,
  Button,
  Card,
  Field,
  Screen,
  Skeleton,
  StatusPill,
  Toast,
} from '../components';
import { ContactActions } from '../components/ContactActions';
import {
  BackspaceIcon,
  LockIcon,
  MonitorIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  PrinterIcon,
  RotateCcwIcon,
  XCircleIcon,
} from '../components/icons';
import { useVisibilityPoll } from '../hooks/useVisibilityPoll';
import { useWakeLock } from '../hooks/useWakeLock';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import {
  clearOperatorSession,
  getOperatorSession,
  setOperatorJoinKey,
  setOperatorSession,
} from '../utils/storage';
import { buildAbsoluteJoinUrl, isLocalhostUrl } from '../utils/url';

interface OperatorPageProps {
  queueId: string;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export default function OperatorPage({
  queueId,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
}: OperatorPageProps) {
  const { lang, t } = useT();
  const [session, setSession] = useState<string | null>(() => getOperatorSession(queueId));
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  const [queue, setQueue] = useState<OperatorQueue | null>(null);
  const [tokenRows, setTokenRows] = useState<OperatorTokenRow[]>([]);
  const [waitSpots, setWaitSpots] = useState<PublicWaitSpot[]>([]);
  const [handover, setHandover] = useState<ShiftHandoverSummary | null>(null);
  const [activeTab, setActiveTab] = useState<'tokens' | 'alerts' | 'safewait' | 'handover'>('tokens');
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState<PauseReason>('STAFF_BREAK');
  const [pauseResume, setPauseResume] = useState('');
  const [pauseMessage, setPauseMessage] = useState('');
  const [wsName, setWsName] = useState('');
  const [wsWalkMin, setWsWalkMin] = useState('5');
  const [wsSlots, setWsSlots] = useState('10');
  const [wsAmenities, setWsAmenities] = useState('');
  const [slotDrafts, setSlotDrafts] = useState<Record<string, string>>({});
  const [wsBusy, setWsBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [cooldownActive, setCooldownActive] = useState(false);
  const [cooldownProgress, setCooldownProgress] = useState(0);
  const cooldownRef = useRef<number | null>(null);

  // Dialogs
  const [recallOpen, setRecallOpen] = useState(false);
  const [recallInput, setRecallInput] = useState('');
  const [recallErr, setRecallErr] = useState<string | undefined>(undefined);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issuePhone, setIssuePhone] = useState('');
  const [issueErr, setIssueErr] = useState<string | undefined>(undefined);
  const [issuedNumber, setIssuedNumber] = useState<number | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);

  const wakeActive = useWakeLock(Boolean(session));

  const fetchQueue = useCallback(async () => {
    if (!session) return;
    try {
      const api = await getApiClient();
      const [q, list, spots, ho] = await Promise.all([
        api.getOperatorQueue(queueId, session),
        api.getOperatorTokens(queueId, session),
        api.getWaitSpots(queueId).catch(() => []),
        api.getHandoverSummary(queueId, session).catch(() => null),
      ]);
      setQueue(q);
      setTokenRows(list.tokens);
      setWaitSpots(spots);
      setHandover(ho);
      setOperatorJoinKey(queueId, q.joinKey);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearOperatorSession(queueId);
        setSession(null);
      } else {
        setError(t('join.errNetworkBody'));
      }
    } finally {
      setLoading(false);
    }
  }, [queueId, session, t]);

  useEffect(() => {
    if (session) {
      setLoading(true);
      void fetchQueue();
    }
  }, [session, fetchQueue]);

  useVisibilityPoll(fetchQueue, CONFIG.POLL_OPERATOR_MS, Boolean(session));

  useEffect(() => {
    const onMock = () => void fetchQueue();
    window.addEventListener('baari:mock-updated', onMock);
    window.addEventListener('storage', onMock);
    return () => {
      window.removeEventListener('baari:mock-updated', onMock);
      window.removeEventListener('storage', onMock);
    };
  }, [fetchQueue]);

  const startCooldown = () => {
    setCooldownActive(true);
    setCooldownProgress(0);
    const start = Date.now();
    if (cooldownRef.current) window.clearInterval(cooldownRef.current);
    cooldownRef.current = window.setInterval(() => {
      const pct = Math.min(1, (Date.now() - start) / CALL_NEXT_LOCK_MS);
      setCooldownProgress(pct);
      if (pct >= 1) {
        if (cooldownRef.current) window.clearInterval(cooldownRef.current);
        cooldownRef.current = null;
        setCooldownActive(false);
        setCooldownProgress(0);
      }
    }, 50);
  };

  useEffect(
    () => () => {
      if (cooldownRef.current) window.clearInterval(cooldownRef.current);
    },
    []
  );

  const submitPin = useCallback(
    async (value: string) => {
      setPinBusy(true);
      setPinError(null);
      try {
        const api = await getApiClient();
        const res = await api.login(queueId, value);
        setOperatorSession(queueId, res.operatorToken);
        setOperatorJoinKey(queueId, res.joinKey);
        setSession(res.operatorToken);
        setPin('');
      } catch (err) {
        setPin('');
        if (err instanceof ApiError && err.code === 'LOCKED_OUT') {
          setPinError(t('op.pinLocked'));
        } else {
          setPinError(t('op.pinWrong'));
        }
      } finally {
        setPinBusy(false);
      }
    },
    [queueId, t]
  );

  const handleDigit = (d: string) => {
    if (pinBusy || pin.length >= 4) return;
    const next = `${pin}${d}`;
    setPin(next);
    setPinError(null);
    if (next.length === 4) {
      void submitPin(next);
    }
  };

  const handleConflict = async () => {
    setToastMsg(t('op.conflictToast'));
    await fetchQueue();
  };

  const handleCallNext = async () => {
    if (!session || !queue || cooldownActive) return;
    startCooldown();
    try {
      const api = await getApiClient();
      const res = await api.callNext(queueId, session, queue.version);
      if (res.queueEmpty) setToastMsg(t('op.queueEmptyToast'));
      await fetchQueue();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handleConflict();
      } else {
        setError(t('join.errNetworkBody'));
      }
    }
  };

  const handleNotHere = async () => {
    if (!session || !queue || queue.nowServing === 0) return;
    try {
      const api = await getApiClient();
      await api.markMissed(queueId, session, queue.version);
      await fetchQueue();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) await handleConflict();
    }
  };

  const handleRecall = async (num: number) => {
    if (!session || !queue) return;
    if (!Number.isInteger(num) || num <= 0) {
      setRecallErr(t('op.recallErr'));
      return;
    }
    try {
      const api = await getApiClient();
      const result = await api.recall(queueId, session, num, queue.version);
      setQueue(current => current ? { ...current, version: result.version } : current);
      await fetchQueue();
      setRecallOpen(false);
      setRecallInput('');
      setRecallErr(undefined);
      setToastMsg(`#${num} → ${t('op.upNext')}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handleConflict();
        setRecallOpen(false);
      } else {
        setRecallErr(t('op.recallErr'));
      }
    }
  };

  const handleIssueSubmit = async () => {
    if (!session) return;
    if (issuePhone.trim().length > 0 && !normalizeIndianPhone(issuePhone)) {
      setIssueErr(t('join.phoneError'));
      return;
    }
    setIssueErr(undefined);
    try {
      const api = await getApiClient();
      const res = await api.issueToken(queueId, session, {
        phone: issuePhone.trim() || undefined,
        lang,
      });
      setIssueOpen(false);
      setIssuePhone('');
      setIssuedNumber(res.number);
      await fetchQueue();
    } catch {
      setIssueErr(t('join.errNetworkBody'));
    }
  };

  const handleStatusChange = async (
    status: 'serving' | 'paused' | 'closed',
    options?: { pauseReason?: PauseReason; pauseMessage?: string; expectedResumeAt?: string }
  ) => {
    if (!session || !queue) return;
    try {
      const api = await getApiClient();
      await api.setStatus(queueId, session, status, queue.version, options);
      setCloseOpen(false);
      setPauseOpen(false);
      setPauseMessage('');
      setPauseResume('');
      await fetchQueue();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) await handleConflict();
    }
  };

  const handleAddWaitSpot = async () => {
    if (!session || wsName.trim().length < 2) return;
    setWsBusy(true);
    try {
      const api = await getApiClient();
      await api.upsertWaitSpot(queueId, session, {
        name: wsName.trim(),
        type: 'WAITING_HALL',
        walkingMinutes: Math.max(0, Math.round(Number(wsWalkMin) || 0)),
        amenities: wsAmenities.split(',').map(v => v.trim()).filter(Boolean),
        availableSlots: Math.max(0, Math.round(Number(wsSlots) || 0)),
        status: 'OPEN',
        verificationSource: 'OPERATOR_REPORTED',
      });
      setWsName('');
      setWsAmenities('');
      setToastMsg('SafeWait location saved');
      await fetchQueue();
    } catch {
      setToastMsg(t('join.errNetworkBody'));
    } finally {
      setWsBusy(false);
    }
  };

  const handleWaitSpotStatus = async (spotId: string, status: WaitSpotStatus) => {
    if (!session) return;
    try {
      const api = await getApiClient();
      await api.updateWaitSpot(queueId, session, spotId, { status });
      await fetchQueue();
    } catch {
      setToastMsg(t('join.errNetworkBody'));
    }
  };

  const saveWaitSpotSlots = async (spotId: string) => {
    if (!session) return;
    const value = slotDrafts[spotId];
    if (value === undefined || !/^\d+$/.test(value)) return;
    try {
      const api = await getApiClient();
      await api.updateWaitSpot(queueId, session, spotId, { availableSlots: Number(value) });
      setSlotDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== spotId)));
      await fetchQueue();
      setToastMsg('Availability updated');
    } catch {
      setToastMsg(t('join.errNetworkBody'));
    }
  };

  const handleDeleteWaitSpot = async (spotId: string) => {
    if (!session) return;
    try {
      const api = await getApiClient();
      await api.deleteWaitSpot(queueId, session, spotId);
      await fetchQueue();
    } catch {
      setToastMsg(t('join.errNetworkBody'));
    }
  };

  const deliveryBadge = (d: AlertDeliveryStatus) => {
    const map: Record<AlertDeliveryStatus, { label: string; bg: string; ink: string; border: string }> = {
      sent: {
        label: t('op.alertSent'),
        bg: 'var(--status-your-turn-bg)',
        ink: 'var(--status-your-turn-ink)',
        border: 'var(--status-your-turn-border)',
      },
      failed: {
        label: t('op.alertFailed'),
        bg: 'var(--status-missed-bg)',
        ink: 'var(--status-missed-ink)',
        border: 'var(--status-missed-border)',
      },
      no_phone: {
        label: t('op.alertNoPhone'),
        bg: 'var(--status-served-bg)',
        ink: 'var(--status-served-ink)',
        border: 'var(--status-served-border)',
      },
      pending: {
        label: t('op.alertPending'),
        bg: 'var(--status-waiting-bg)',
        ink: 'var(--status-waiting-ink)',
        border: 'var(--status-waiting-border)',
      },
    };
    const s = map[d];
    return (
      <span
        className="inline-flex items-center rounded-[var(--radius-pill)] border px-2.5 py-0.5 text-xs font-semibold"
        style={{ backgroundColor: s.bg, color: s.ink, borderColor: s.border }}
      >
        {s.label}
      </span>
    );
  };

  if (!session) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
    return (
      <Screen
        theme={theme}
        onToggleTheme={onToggleTheme}
        headerTitle={t('op.pinTitle')}
        breadcrumb={t('hub.title')}
        title={t('op.pinTitle')}
        onBack={onBack}
      >
        <p className="text-base text-text-muted">{t('op.pinSubtitle')}</p>
        <Card className="space-y-5 py-6">
          <div
            role="img"
            className="flex justify-center gap-4"
            aria-label={`${pin.length} of 4 digits entered`}
          >
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={[
                  'h-4 w-4 rounded-full border-2 transition-colors',
                  i < pin.length ? 'border-accent bg-accent' : 'border-border-strong bg-transparent',
                ].join(' ')}
              />
            ))}
          </div>

          {pinError ? <Banner tone="error">{pinError}</Banner> : null}

          <div className="mx-auto grid max-w-[280px] grid-cols-3 gap-2.5">
            {keys.map((d) => (
              <button
                key={d}
                type="button"
                disabled={pinBusy}
                onClick={() => handleDigit(d)}
                className="flex min-h-[60px] items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface-sunken text-2xl font-bold tabular-nums text-text active:scale-95"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              disabled={pinBusy}
              onClick={() => setPin('')}
              className="flex min-h-[60px] items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-sm font-semibold text-text-muted"
            >
              {t('op.pinClear')}
            </button>
            <button
              type="button"
              disabled={pinBusy}
              onClick={() => handleDigit('0')}
              className="flex min-h-[60px] items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface-sunken text-2xl font-bold tabular-nums text-text active:scale-95"
            >
              0
            </button>
            <button
              type="button"
              disabled={pinBusy}
              aria-label={t('op.pinClear')}
              onClick={() => setPin((p) => p.slice(0, -1))}
              className="flex min-h-[60px] items-center justify-center rounded-[var(--radius-md)] border border-border bg-surface text-text"
            >
              <BackspaceIcon width={22} height={22} />
            </button>
          </div>
        </Card>
      </Screen>
    );
  }

  if (loading && !queue) {
    return (
      <Screen theme={theme} onToggleTheme={onToggleTheme} headerTitle={t('hub.operatorCard')} onBack={onBack}>
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-24 w-full" />
      </Screen>
    );
  }

  const isClosed = queue?.status === 'closed';
  const isPaused = queue?.status === 'paused';
  const isNotStarted = queue?.status === 'open';
  const updatedTime = queue
    ? new Date(queue.updatedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '';

  const calledRow = tokenRows.find((r) => r.status === 'called');
  const activeRows = tokenRows.filter((r) => r.status === 'called' || r.status === 'waiting' || r.status === 'missed');
  const alertRows = tokenRows.filter((r) => r.alertedAt !== null || r.alertDelivery === 'failed');
  const showLocalhostWarn = queue ? isLocalhostUrl(buildAbsoluteJoinUrl(queue.queueId, queue.joinKey)) : false;

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={t('hub.operatorCard')}
      breadcrumb={queue?.name}
      onBack={onBack}
      maxWidthClass="max-w-3xl"
    >
      {error ? (
        <Banner tone="error" actionLabel={t('common.retry')} onAction={() => void fetchQueue()}>
          {error}
        </Banner>
      ) : null}

      {showLocalhostWarn ? <Banner tone="warning">{t('common.localhostWarn')}</Banner> : null}

      {queue ? (
        <>
          {/* Dominant Now Serving dashboard hero */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h1 className="text-lg font-extrabold text-text">{queue.name}</h1>
                <p className="text-xs font-medium text-text-muted">
                  {t('common.updated')}: {updatedTime}
                  {wakeActive ? ` · ${t('common.keepAwakeOn')}` : ''}
                </p>
              </div>
              <StatusPill
                status={
                  isClosed
                    ? 'closed'
                    : isPaused
                      ? 'paused'
                      : queue.status === 'serving'
                        ? 'your_turn'
                        : 'waiting'
                }
              />
            </div>

            <div className="flex flex-wrap items-end justify-between gap-4 border-y border-border py-4">
              <div>
                <p className="text-xs font-bold tracking-wider text-text-muted uppercase">
                  {t('common.nowServing')}
                </p>
                <p className="baari-big-number text-text">
                  {queue.nowServing > 0 ? queue.nowServing : '—'}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4 text-right">
                <div>
                  <p className="text-xs font-semibold text-text-muted uppercase">
                    {t('common.waitingCount')}
                  </p>
                  <p className="text-3xl font-extrabold tabular-nums text-text">
                    {queue.waitingCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-text-muted uppercase">
                    {t('common.servedCount')}
                  </p>
                  <p className="text-3xl font-extrabold tabular-nums text-text">
                    {queue.servedCount}
                  </p>
                </div>
              </div>
            </div>

            {!isClosed ? (
              <div className="relative overflow-hidden rounded-[var(--radius-md)]">
                <Button
                  variant="primary"
                  fullWidth
                  disabled={cooldownActive || isPaused}
                  onClick={() => void handleCallNext()}
                  className="min-h-[64px] text-lg font-extrabold"
                >
                  {cooldownActive ? (
                    <span>{t('op.cooldown')}</span>
                  ) : (
                    <span className="flex flex-col items-center leading-tight">
                      <span>{isNotStarted ? t('op.startServing') : t('op.callNext')}</span>
                      <span lang="hi" className="text-xs font-semibold">
                        {isNotStarted ? 'सेवा शुरू करें' : 'अगला बुलाएं'}
                      </span>
                    </span>
                  )}
                </Button>
                {cooldownActive ? (
                  <div
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 h-1.5 bg-accent-ink/45 transition-all duration-75"
                    style={{ width: `${Math.round(cooldownProgress * 100)}%` }}
                  />
                ) : null}
              </div>
            ) : null}
          </Card>

          {/* Contact currently called token directly */}
          {calledRow?.phone ? (
            <Card className="space-y-2.5 border-[var(--status-your-turn-border)]">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-text">
                  {t('op.contactCurrent')} — #{calledRow.number}
                  {calledRow.name ? ` · ${calledRow.name}` : ''}
                </p>
                <StatusPill status="your_turn" />
              </div>
              {(calledRow.acknowledgedAt || calledRow.arrivedAt) ? (
                <p className="text-xs font-semibold text-accent">
                  {calledRow.arrivedAt
                    ? t('faircall.reachedGateDone')
                    : t('faircall.onMyWayDone')}
                </p>
              ) : null}
              <ContactActions
                phone={calledRow.phone}
                tokenId={calledRow.tokenId}
                tokenNumber={calledRow.number}
                placeName={queue.name}
                peopleAhead={0}
                defaultLang={calledRow.lang}
                onCopied={() => setToastMsg(t('common.msgCopied'))}
              />
            </Card>
          ) : null}

          {/* Grouped secondary action toolbar */}
          <Card className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Button
              variant="secondary"
              disabled={isClosed || queue.nowServing === 0}
              onClick={() => void handleNotHere()}
              className="flex-col gap-0.5 px-2 py-2.5"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <XCircleIcon width={16} height={16} />
                {t('op.notHere')}
              </span>
              <span lang="hi" className="text-[11px] font-medium text-text-muted">मौजूद नहीं</span>
            </Button>
            <Button
              variant="secondary"
              disabled={isClosed}
              onClick={() => setRecallOpen(true)}
              className="flex-col gap-0.5 px-2 py-2.5"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <RotateCcwIcon width={16} height={16} />
                {t('op.recall')}
              </span>
              <span lang="hi" className="text-[11px] font-medium text-text-muted">फिर बुलाएं</span>
            </Button>
            <Button
              variant="secondary"
              disabled={isClosed}
              onClick={() => setIssueOpen(true)}
              className="flex-col gap-0.5 px-2 py-2.5"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold">
                <PlusIcon width={16} height={16} />
                {t('op.issueWalkIn')}
              </span>
              <span lang="hi" className="text-[11px] font-medium text-text-muted">नंबर जारी करें</span>
            </Button>
            <Button
              variant="secondary"
              disabled={isClosed}
              onClick={() => (isPaused ? void handleStatusChange('serving') : setPauseOpen(true))}
              className="flex-col gap-0.5 px-2 py-2.5"
            >
              <span className="flex items-center gap-1.5 text-sm font-bold">
                {isPaused ? <PlayIcon width={16} height={16} /> : <PauseIcon width={16} height={16} />}
                {isPaused ? t('op.resume') : t('op.pause')}
              </span>
              <span lang="hi" className="text-[11px] font-medium text-text-muted">
                {isPaused ? 'फिर शुरू करें' : 'रोकें'}
              </span>
            </Button>
          </Card>

          {!isClosed ? (
            <div className="flex justify-end">
              <Button
                variant="secondary"
                onClick={async () => {
                  if (!session) return;
                  try {
                    const api = await getApiClient();
                    const res = await api.coldCheck(queueId, session);
                    setToastMsg(
                      res.coldNight
                        ? `${res.coldLowC} °C — Cold night banner active`
                        : `${res.coldLowC ?? ''} °C — Not below 8 °C`
                    );
                    void fetchQueue();
                  } catch {
                    setToastMsg(t('join.errNetworkBody'));
                  }
                }}
              >
                {t('continuity.checkColdNight')}
              </Button>
            </div>
          ) : null}

          {/* Tabs: Tokens list / Alerts panel */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
              <button
                type="button"
                aria-pressed={activeTab === 'tokens'}
                onClick={() => setActiveTab('tokens')}
                className={[
                  'min-h-[44px] rounded-[var(--radius-md)] px-3 text-xs font-bold sm:px-4 sm:text-sm',
                  activeTab === 'tokens'
                    ? 'bg-accent text-accent-ink'
                    : 'bg-surface-sunken text-text-muted',
                ].join(' ')}
              >
                {t('op.upNext')} ({activeRows.length})
              </button>
              <button
                type="button"
                aria-pressed={activeTab === 'alerts'}
                onClick={() => setActiveTab('alerts')}
                className={[
                  'min-h-[44px] rounded-[var(--radius-md)] px-3 text-xs font-bold sm:px-4 sm:text-sm',
                  activeTab === 'alerts'
                    ? 'bg-accent text-accent-ink'
                    : 'bg-surface-sunken text-text-muted',
                ].join(' ')}
              >
                {t('op.alertsTab')} ({alertRows.length})
              </button>
              <button
                type="button"
                aria-pressed={activeTab === 'safewait'}
                onClick={() => setActiveTab('safewait')}
                className={[
                  'min-h-[44px] rounded-[var(--radius-md)] px-3 text-xs font-bold sm:px-4 sm:text-sm',
                  activeTab === 'safewait'
                    ? 'bg-accent text-accent-ink'
                    : 'bg-surface-sunken text-text-muted',
                ].join(' ')}
              >
                SafeWait ({waitSpots.length})
              </button>
              <button
                type="button"
                aria-pressed={activeTab === 'handover'}
                onClick={() => setActiveTab('handover')}
                className={[
                  'min-h-[44px] rounded-[var(--radius-md)] px-3 text-xs font-bold sm:px-4 sm:text-sm',
                  activeTab === 'handover'
                    ? 'bg-accent text-accent-ink'
                    : 'bg-surface-sunken text-text-muted',
                ].join(' ')}
              >
                {t('continuity.handoverTitle')}
              </button>
            </div>

            {activeTab === 'safewait' ? (
              <div className="space-y-4">
                <div className="grid gap-2 sm:grid-cols-3">
                  <Field
                    label="Location name"
                    placeholder="e.g. Waiting Hall"
                    value={wsName}
                    onInput={(e) => setWsName((e.target as HTMLInputElement).value)}
                    onChange={(e) => setWsName((e.target as HTMLInputElement).value)}
                  />
                  <Field
                    label="Walk (min)"
                    type="number"
                    inputMode="numeric"
                    value={wsWalkMin}
                    onInput={(e) => setWsWalkMin((e.target as HTMLInputElement).value)}
                    onChange={(e) => setWsWalkMin((e.target as HTMLInputElement).value)}
                  />
                  <Field
                    label="Available seats"
                    type="number"
                    inputMode="numeric"
                    value={wsSlots}
                    onInput={(e) => setWsSlots((e.target as HTMLInputElement).value)}
                    onChange={(e) => setWsSlots((e.target as HTMLInputElement).value)}
                  />
                </div>
                <Field
                  label="Amenities"
                  placeholder="Separate with commas"
                  value={wsAmenities}
                  onInput={e => setWsAmenities((e.target as HTMLInputElement).value)}
                  onChange={e => setWsAmenities((e.target as HTMLInputElement).value)}
                />
                <Button variant="primary" fullWidth disabled={wsBusy} onClick={() => void handleAddWaitSpot()}>
                  Add SafeWait location
                </Button>
                <div className="divide-y divide-border">
                  {waitSpots.length === 0 ? (
                    <p className="py-3 text-center text-sm text-text-muted">No SafeWait locations added yet.</p>
                  ) : (
                    waitSpots.map((spot) => (
                      <div key={spot.spotId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                        <div>
                          <p className="font-bold text-text">{spot.name}</p>
                          <p className="text-xs text-text-muted">
                            {spot.effectiveStatus} · {spot.walkingMinutes} min · {spot.availableSlots ?? 0} seats
                          </p>
                        </div>
                        <div className="flex items-end gap-2">
                          <Field
                            label="Available seats"
                            type="number"
                            inputMode="numeric"
                            value={slotDrafts[spot.spotId] ?? String(spot.availableSlots ?? '')}
                            onInput={e => setSlotDrafts(s => ({ ...s, [spot.spotId]: (e.target as HTMLInputElement).value }))}
                            onChange={e => setSlotDrafts(s => ({ ...s, [spot.spotId]: (e.target as HTMLInputElement).value }))}
                          />
                          <Button variant="secondary" disabled={slotDrafts[spot.spotId] === undefined}
                            onClick={() => void saveWaitSpotSlots(spot.spotId)}>Save</Button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(['OPEN', 'FULL', 'CLOSED'] as WaitSpotStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => void handleWaitSpotStatus(spot.spotId, st)}
                              className={[
                                'rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-bold',
                                spot.status === st
                                  ? 'border-accent bg-accent-soft text-accent-soft-ink'
                                  : 'border-border bg-surface-sunken text-text-muted',
                              ].join(' ')}
                            >
                              {st}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => void handleDeleteWaitSpot(spot.spotId)}
                            className="rounded-[var(--radius-sm)] border border-border px-2.5 py-1 text-xs font-semibold text-status-missed-ink"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : activeTab === 'handover' ? (
              handover ? (
                <div className="space-y-3 text-sm">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-[var(--radius-md)] bg-surface-sunken p-2.5 text-center">
                      <p className="text-[11px] font-semibold text-text-muted uppercase">Status</p>
                      <p className="font-bold text-text">{handover.status}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-surface-sunken p-2.5 text-center">
                      <p className="text-[11px] font-semibold text-text-muted uppercase">Serving</p>
                      <p className="font-bold tabular-nums text-text">#{handover.nowServing}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-surface-sunken p-2.5 text-center">
                      <p className="text-[11px] font-semibold text-text-muted uppercase">Waiting</p>
                      <p className="font-bold tabular-nums text-text">{handover.waitingCount}</p>
                    </div>
                    <div className="rounded-[var(--radius-md)] bg-surface-sunken p-2.5 text-center">
                      <p className="text-[11px] font-semibold text-text-muted uppercase">Missed</p>
                      <p className="font-bold tabular-nums text-text">{handover.missedCount}</p>
                    </div>
                  </div>
                  <div className="divide-y divide-border rounded-[var(--radius-md)] border border-border">
                    {handover.recentEvents.length === 0 ? (
                      <p className="p-3 text-center text-xs text-text-muted">No recent events recorded.</p>
                    ) : (
                      handover.recentEvents.slice(0, 12).map((ev) => (
                        <div key={ev.eventId} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                          <span className="font-semibold text-text">{ev.eventType}</span>
                          <span className="text-text-muted">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : (
                <p className="py-4 text-center text-sm text-text-muted">{t('common.loading')}</p>
              )
            ) : activeTab === 'tokens' ? (
              activeRows.length === 0 ? (
                <p className="py-4 text-center text-sm text-text-muted">{t('op.emptyWaiting')}</p>
              ) : (
                <div className="divide-y divide-border">
                  {activeRows.slice(0, 25).map((row) => (
                    <div key={row.tokenId} className="space-y-2.5 py-3.5 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="text-lg font-extrabold tabular-nums text-text">
                            #{row.number}
                          </span>
                          {row.name ? (
                            <span className="text-sm font-semibold text-text-muted">{row.name}</span>
                          ) : null}
                          {row.recalled ? (
                            <span className="rounded-[var(--radius-pill)] bg-warm-soft px-2 py-0.5 text-[11px] font-bold text-warm-ink">
                              Recalled
                            </span>
                          ) : null}
                          {row.arrivedAt ? (
                            <span className="rounded-[var(--radius-pill)] bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-soft-ink">
                              At gate
                            </span>
                          ) : row.acknowledgedAt ? (
                            <span className="rounded-[var(--radius-pill)] bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent-soft-ink">
                              On the way
                            </span>
                          ) : null}
                          {row.status === 'called' && row.graceExpiresAt &&
                            Date.now() >= Date.parse(row.graceExpiresAt) && !row.arrivedAt ? (
                            <span className="text-xs font-semibold text-warm-ink">Grace period ended</span>
                          ) : null}
                          {row.selectedWalkingMinutes ? (
                            <span className="text-[11px] font-medium text-text-muted">
                              {row.selectedWalkingMinutes}m walk
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2">
                          {deliveryBadge(row.alertDelivery)}
                          <StatusPill
                            status={
                              row.status === 'called'
                                ? 'your_turn'
                                : row.status === 'missed'
                                  ? 'missed'
                                  : 'waiting'
                            }
                          />
                        </div>
                      </div>
                      {row.phone ? (
                        <ContactActions
                          phone={row.phone}
                          tokenId={row.tokenId}
                          tokenNumber={row.number}
                          placeName={queue.name}
                          peopleAhead={row.status === 'called' ? 0 : Math.max(1, row.number - queue.nowServing)}
                          defaultLang={row.lang}
                          onCopied={() => setToastMsg(t('common.msgCopied'))}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              )
            ) : alertRows.length === 0 ? (
              <p className="py-4 text-center text-sm text-text-muted">{t('op.alertsEmpty')}</p>
            ) : (
              <div className="divide-y divide-border">
                {alertRows.map((row) => (
                  <div key={row.tokenId} className="space-y-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-base font-bold tabular-nums text-text">
                          #{row.number} {row.name ? `· ${row.name}` : ''}
                        </span>
                        <p className="text-xs text-text-muted">
                          {row.alertedAt
                            ? new Date(row.alertedAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '—'}
                        </p>
                      </div>
                      {deliveryBadge(row.alertDelivery)}
                    </div>
                    {row.phone ? (
                      <ContactActions
                        phone={row.phone}
                        tokenId={row.tokenId}
                        tokenNumber={row.number}
                        placeName={queue.name}
                        peopleAhead={Math.max(0, row.number - queue.nowServing)}
                        defaultLang={row.lang}
                        onCopied={() => setToastMsg(t('common.msgCopied'))}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
            )}

            <p className="border-t border-border pt-3 text-xs text-text-muted">{t('op.honestyNote')}</p>
          </Card>

          {/* Screens & separated destructive section */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Card className="space-y-2.5">
              <p className="text-xs font-bold tracking-wider text-text-muted uppercase">
                {t('op.links')}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" onClick={() => onNavigate(`/q/${queueId}/poster`)}>
                  <PrinterIcon width={16} height={16} />
                  <span>Poster</span>
                </Button>
                <Button variant="secondary" onClick={() => onNavigate(`/q/${queueId}/board`)}>
                  <MonitorIcon width={16} height={16} />
                  <span>Board</span>
                </Button>
              </div>
              <Button
                variant="ghost"
                fullWidth
                onClick={() => {
                  clearOperatorSession(queueId);
                  setSession(null);
                }}
              >
                <LockIcon width={16} height={16} />
                <span>{t('op.signOut')}</span>
              </Button>
            </Card>

            <Card className="space-y-2.5 border-[var(--status-missed-border)]/40">
              <p className="text-xs font-bold tracking-wider text-text-muted uppercase">
                {t('op.dangerZone')}
              </p>
              {!isClosed ? (
                <Button variant="danger" fullWidth onClick={() => setCloseOpen(true)}>
                  {t('op.closeQueue')}
                </Button>
              ) : (
                <StatusPill status="closed" />
              )}
            </Card>
          </div>
        </>
      ) : null}

      {/* Pause with reason modal (Queue Continuity) */}
      {pauseOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pause queue"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <Card className="w-full max-w-sm space-y-4">
            <h2 className="text-lg font-bold text-text">Pause queue</h2>
            <div className="space-y-1.5">
              <label htmlFor="pause-reason" className="text-xs font-semibold text-text-muted uppercase">
                Reason
              </label>
              <select
                id="pause-reason"
                className="min-h-[44px] w-full rounded-[var(--radius-md)] border border-border bg-surface px-3 text-sm text-text"
                value={pauseReason}
                onChange={(e) => setPauseReason(e.target.value as PauseReason)}
              >
                <option value="STAFF_BREAK">Staff break</option>
                <option value="COUNTER_DELAY">Counter delay</option>
                <option value="SYSTEM_ISSUE">System issue</option>
                <option value="WEATHER">Weather</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <Field
              label="Expected resumption (optional)"
              placeholder="e.g. 08:00 AM"
              value={pauseResume}
              onInput={(e) => setPauseResume((e.target as HTMLInputElement).value)}
              onChange={(e) => setPauseResume((e.target as HTMLInputElement).value)}
            />
            <Field
              label="Public note (optional)"
              placeholder="e.g. Registration resumes shortly."
              value={pauseMessage}
              onInput={(e) => setPauseMessage((e.target as HTMLInputElement).value)}
              onChange={(e) => setPauseMessage((e.target as HTMLInputElement).value)}
            />
            <div className="flex gap-2">
              <Button variant="secondary" fullWidth onClick={() => setPauseOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                fullWidth
                onClick={() =>
                  void handleStatusChange('paused', {
                    pauseReason,
                    expectedResumeAt: pauseResume.trim() || undefined,
                    pauseMessage: pauseMessage.trim() || undefined,
                  })
                }
              >
                Pause
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* Recall modal */}
      {recallOpen && queue ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('op.recallTitle')}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center"
        >
          <Card className="w-full max-w-sm space-y-4">
            <BilingualLine en={t('op.recallTitle')} hi="नंबर फिर बुलाएं" as="h2" className="text-lg font-bold" />
            <p className="text-sm text-text-muted">{t('op.recallHint')}</p>
            {queue.missedNumbers.length > 0 ? (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-text-muted uppercase">{t('op.missedHeading')}</p>
                <div className="flex flex-wrap gap-2">
                  {queue.missedNumbers.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => void handleRecall(n)}
                      className="min-h-[48px] rounded-[var(--radius-sm)] border border-accent bg-accent-soft px-3.5 text-base font-bold tabular-nums text-accent-soft-ink"
                    >
                      #{n}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <Field
              label={t('op.recall')}
              type="number"
              inputMode="numeric"
              placeholder="e.g. 31"
              value={recallInput}
              error={recallErr}
              onInput={(e) => setRecallInput((e.target as HTMLInputElement).value)}
              onChange={(e) => setRecallInput((e.target as HTMLInputElement).value)}
            />
            <div className="flex gap-2">
              <Button variant="secondary" fullWidth onClick={() => setRecallOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" fullWidth onClick={() => void handleRecall(Number(recallInput))}>
                {t('op.recallSubmit')}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* Issue paper slip modal */}
      {issueOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('op.issueTitle')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <Card className="w-full max-w-sm space-y-4">
            <h2 className="text-lg font-bold text-text">{t('op.issueTitle')}</h2>
            <Field
              label={t('op.issuePhoneLabel')}
              type="tel"
              inputMode="numeric"
              maxLength={10}
              placeholder="10-digit number"
              value={issuePhone}
              error={issueErr}
              onInput={(e) =>
                setIssuePhone((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10))
              }
              onChange={(e) =>
                setIssuePhone((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10))
              }
            />
            <div className="flex gap-2">
              <Button variant="secondary" fullWidth onClick={() => setIssueOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" fullWidth onClick={() => void handleIssueSubmit()}>
                {t('op.issueSubmit')}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* Walk-in slip result */}
      {issuedNumber !== null && queue ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('op.walkInTitle')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <Card className="baari-poster-sheet w-full max-w-sm space-y-4 py-8 text-center">
            <p className="text-sm font-semibold text-text-muted">{queue.name}</p>
            <p className="text-base font-bold text-text">{t('op.walkInTitle')}</p>
            <p className="baari-big-number text-text">#{issuedNumber}</p>
            <p className="text-sm text-text-muted">{t('op.walkInHint')}</p>
            <div className="no-print flex gap-2 pt-2">
              <Button variant="secondary" fullWidth onClick={() => window.print()}>
                <PrinterIcon width={18} height={18} />
                {t('op.printSlip')}
              </Button>
              <Button variant="primary" fullWidth onClick={() => setIssuedNumber(null)}>
                {t('common.close')}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* Close confirm dialog */}
      {closeOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('op.closeConfirmTitle')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <Card className="w-full max-w-sm space-y-4">
            <h2 className="text-lg font-bold text-text">{t('op.closeConfirmTitle')}</h2>
            <p className="text-sm text-text-muted">{t('op.closeConfirmBody')}</p>
            <div className="flex gap-2">
              <Button variant="secondary" fullWidth onClick={() => setCloseOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" fullWidth onClick={() => void handleStatusChange('closed')}>
                {t('op.closeConfirmAction')}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
