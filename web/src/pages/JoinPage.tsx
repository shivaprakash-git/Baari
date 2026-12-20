import { useCallback, useEffect, useState } from 'react';
import { formatClockIst, normalizeIndianPhone } from '@shared/logic/index';
import type { PublicQueue } from '@shared/types';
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
} from '../components';
import { ColdNightSection } from '../components/ColdNightSection';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { unlockAlertAudio } from '../utils/alert';
import { getDeviceTokenId, setDeviceTokenId, setTokenQueueOrigin } from '../utils/storage';
import { buildJoinPath } from '../utils/url';

interface JoinPageProps {
  queueId: string;
  joinKey: string;
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export default function JoinPage({
  queueId,
  joinKey,
  theme,
  onToggleTheme,
  onNavigate,
  onBack,
}: JoinPageProps) {
  const { lang, t } = useT();
  const [queue, setQueue] = useState<PublicQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<'network' | 'not_found' | null>(null);
  const [joinError, setJoinError] = useState<'wrong_key' | 'closed' | 'network' | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const api = await getApiClient();
      const existing = getDeviceTokenId(queueId);
      if (existing) {
        try {
          await api.getToken(existing);
          setTokenQueueOrigin(existing, queueId, buildJoinPath(queueId, joinKey));
          onNavigate(`/t/${existing}`);
          return;
        } catch {
          /* stored token expired */
        }
      }
      setQueue(await api.getQueue(queueId));
    } catch (err) {
      setLoadError(err instanceof ApiError && err.status === 404 ? 'not_found' : 'network');
    } finally {
      setLoading(false);
    }
  }, [queueId, joinKey, onNavigate]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleJoin = async () => {
    unlockAlertAudio();
    if (!joinKey.trim()) {
      setJoinError('wrong_key');
      return;
    }
    if (phone.trim().length > 0 && !normalizeIndianPhone(phone)) {
      setPhoneError(t('join.phoneError'));
      return;
    }
    setPhoneError(undefined);
    setJoinError(null);
    setSubmitting(true);
    try {
      const api = await getApiClient();
      const res = await api.joinQueue(queueId, {
        joinKey,
        name: name.trim() || undefined,
        phone: phone.trim() || undefined,
        lang,
        existingTokenId: getDeviceTokenId(queueId),
      });
      setDeviceTokenId(queueId, res.tokenId);
      setTokenQueueOrigin(res.tokenId, queueId, buildJoinPath(queueId, joinKey));
      onNavigate(`/t/${res.tokenId}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setJoinError('wrong_key');
      } else if (err instanceof ApiError && err.status === 409) {
        setJoinError('closed');
      } else {
        setJoinError('network');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Screen theme={theme} onToggleTheme={onToggleTheme} headerTitle={t('join.title')} onBack={onBack}>
        <Skeleton className="h-10 w-2/3" />
        <Card className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-14 w-full" />
        </Card>
      </Screen>
    );
  }

  if (loadError) {
    return (
      <Screen
        theme={theme}
        onToggleTheme={onToggleTheme}
        headerTitle={t('join.title')}
        title={loadError === 'not_found' ? t('notFound.title') : t('join.errNetworkTitle')}
        onBack={onBack}
      >
        <Banner tone="error" actionLabel={t('common.retry')} onAction={() => void loadQueue()}>
          {loadError === 'not_found' ? t('notFound.body') : t('join.errNetworkBody')}
        </Banner>
        {loadError === 'not_found' ? (
          <Button variant="primary" fullWidth onClick={() => onNavigate('/')}>
            {t('notFound.backHome')}
          </Button>
        ) : null}
      </Screen>
    );
  }

  const missingOrBadKey = !joinKey.trim() || joinError === 'wrong_key';
  const isClosed = queue?.status === 'closed' || joinError === 'closed';
  const startLabel = queue?.serviceStart ? formatClockIst(new Date(queue.serviceStart)) : null;

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={t('join.title')}
      breadcrumb={queue?.name}
      onBack={onBack}
      footer={
        !isClosed && !missingOrBadKey ? (
          <Button variant="primary" fullWidth loading={submitting} onClick={() => void handleJoin()}>
            {submitting ? t('join.ctaBusy') : t('join.cta')}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-2 pt-1">
        <BilingualLine
          as="h1"
          en="Take your number"
          hi="अपना नंबर लें"
          className="text-3xl font-extrabold tracking-tight text-text"
        />
        {queue ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <p className="text-base font-semibold text-text-muted">{queue.name}</p>
            <StatusPill
              status={
                queue.status === 'paused'
                  ? 'paused'
                  : queue.status === 'closed'
                    ? 'closed'
                    : 'waiting'
              }
            />
          </div>
        ) : null}
      </div>

      {queue && queue.coldNight ? (
        <ColdNightSection
          coldNight={queue.coldNight}
          coldLowC={queue.coldLowC}
          places={[]}
          showPlaces={false}
        />
      ) : null}

      {missingOrBadKey ? (
        <Banner tone="error">
          <div className="space-y-0.5">
            <p className="font-bold">{t('join.errWrongKeyTitle')}</p>
            <p>{t('join.errWrongKeyBody')}</p>
          </div>
        </Banner>
      ) : null}

      {isClosed ? (
        <Banner tone="error">
          <div className="space-y-0.5">
            <p className="font-bold">{t('join.errClosedTitle')}</p>
            <p>{t('join.errClosedBody')}</p>
          </div>
        </Banner>
      ) : null}

      {joinError === 'network' ? (
        <Banner tone="error" actionLabel={t('common.retry')} onAction={() => void handleJoin()}>
          <div className="space-y-0.5">
            <p className="font-bold">{t('join.errNetworkTitle')}</p>
            <p>{t('join.errNetworkBody')}</p>
          </div>
        </Banner>
      ) : null}

      {queue && !isClosed && !missingOrBadKey ? (
        <>
          <Card className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-[var(--radius-md)] bg-surface-sunken p-3.5">
                <p className="text-xs font-semibold text-text-muted uppercase">
                  {t('common.waitingCount')}
                </p>
                <p className="mt-1 text-3xl font-extrabold tabular-nums text-text">
                  {queue.waitingCount}
                </p>
              </div>
              <div className="rounded-[var(--radius-md)] bg-surface-sunken p-3.5">
                <p className="text-xs font-semibold text-text-muted uppercase">
                  {t('common.servingStarts')}
                </p>
                <p className="mt-1 text-xl font-extrabold tabular-nums text-text leading-9">
                  {startLabel ?? '—'}
                </p>
              </div>
            </div>
            <BilingualLine
              en="Wait indoors. We will alert you when 10 or fewer people are ahead."
              hi="अंदर इंतज़ार करें। आगे 10 या कम लोग रहने पर अलर्ट मिलेगा।"
              className="text-sm font-medium text-text"
            />
          </Card>

          <Card className="space-y-3">
            <button
              type="button"
              onClick={() => setShowDetails((v) => !v)}
              aria-expanded={showDetails}
              className="flex min-h-[48px] w-full items-center justify-between text-left text-sm font-semibold text-accent"
            >
              <span>{showDetails ? t('join.detailsHide') : t('join.detailsToggle')}</span>
              <span aria-hidden="true">{showDetails ? '−' : '+'}</span>
            </button>

            {showDetails ? (
              <div className="flex flex-col gap-4 pt-1">
                <Field
                  label={t('join.nameLabel')}
                  placeholder={t('join.namePlaceholder')}
                  hint={t('join.nameHint')}
                  value={name}
                  onInput={(e) => setName((e.target as HTMLInputElement).value)}
                  onChange={(e) => setName((e.target as HTMLInputElement).value)}
                />
                <Field
                  label={t('join.phoneLabel')}
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder={t('join.phonePlaceholder')}
                  hint={t('join.phoneHint')}
                  error={phoneError}
                  value={phone}
                  onInput={(e) =>
                    setPhone((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10))
                  }
                  onChange={(e) =>
                    setPhone((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10))
                  }
                />
              </div>
            ) : null}
          </Card>

          <p className="text-center text-xs text-text-muted">{t('join.privacy')}</p>
        </>
      ) : null}
    </Screen>
  );
}
