import { useState } from 'react';
import type { PublicBackupContact, PublicWaitSpot, TokenView } from '@shared/types';
import { getApiClient } from '../api/client';
import { useT } from '../i18n/useT';
import { Banner } from './Banner';
import { Button } from './Button';
import { Card } from './Card';
import { Field } from './Field';

interface Baari2TokenPanelsProps {
  view: TokenView;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

export function Baari2TokenPanels({ view, onRefresh, onToast }: Baari2TokenPanelsProps) {
  const { lang, t } = useT();
  const [busySpotId, setBusySpotId] = useState<string | null>(null);
  const [busyAck, setBusyAck] = useState(false);
  const [bcOpen, setBcOpen] = useState(false);
  const [bcLabel, setBcLabel] = useState('');
  const [bcPhone, setBcPhone] = useState('');
  const [bcConsent, setBcConsent] = useState(false);
  const [bcError, setBcError] = useState<string | null>(null);
  const [bcBusy, setBcBusy] = useState(false);

  const displayState = view.displayState;
  const wb = view.walkBack;
  const waitSpots: PublicWaitSpot[] = view.availableWaitSpots ?? [];
  const backupContacts: PublicBackupContact[] = (view.backupContacts ?? []).filter((c) => !c.revokedAt);

  const handleSelectSpot = async (spot: PublicWaitSpot) => {
    setBusySpotId(spot.spotId);
    try {
      const api = await getApiClient();
      await api.selectWaitSpot(view.tokenId, spot.spotId, spot.walkingMinutes);
      onToast(`${t('safewait.selected')}: ${spot.name}`);
      onRefresh();
    } catch {
      onToast(t('join.errNetworkBody'));
    } finally {
      setBusySpotId(null);
    }
  };

  const handleAck = async () => {
    setBusyAck(true);
    try {
      const api = await getApiClient();
      await api.acknowledgeCall(view.tokenId);
      onToast(t('faircall.onMyWayDone'));
      onRefresh();
    } finally {
      setBusyAck(false);
    }
  };

  const handleArrive = async () => {
    setBusyAck(true);
    try {
      const api = await getApiClient();
      await api.confirmArrival(view.tokenId);
      onToast(t('faircall.reachedGateDone'));
      onRefresh();
    } finally {
      setBusyAck(false);
    }
  };

  const handleAddBackup = async () => {
    setBcError(null);
    if (!bcConsent) {
      setBcError(t('family.consent'));
      return;
    }
    setBcBusy(true);
    try {
      const api = await getApiClient();
      await api.addBackupContact(view.tokenId, {
        label: bcLabel.trim() || undefined,
        phone: bcPhone.trim(),
        lang,
        consent: true,
      });
      setBcLabel('');
      setBcPhone('');
      setBcConsent(false);
      setBcOpen(false);
      onRefresh();
    } catch (err) {
      setBcError(err instanceof Error ? err.message : t('join.errNetworkBody'));
    } finally {
      setBcBusy(false);
    }
  };

  const handleRevokeBackup = async (contactId: string) => {
    try {
      const api = await getApiClient();
      await api.revokeBackupContact(view.tokenId, contactId);
      onToast(t('family.revoked'));
      onRefresh();
    } catch {
      onToast(t('join.errNetworkBody'));
    }
  };

  const statusLabel = (s: PublicWaitSpot['effectiveStatus']) =>
    s === 'OPEN'
      ? t('safewait.open')
      : s === 'FULL'
        ? t('safewait.full')
        : s === 'CLOSED'
          ? t('safewait.closed')
          : t('safewait.unknown');

  const sourceLabel = (src: PublicWaitSpot['verificationSource']) =>
    src === 'FACILITY_VERIFIED'
      ? t('safewait.verifiedFacility')
      : src === 'DEMO_DATA'
        ? t('safewait.verifiedDemo')
        : t('safewait.verifiedOperator');

  return (
    <div className="space-y-4">
      {/* Queue Continuity enhanced pause details */}
      {displayState === 'paused' && (view.queue.pauseReason || view.queue.expectedResumeAt || view.queue.pauseMessage) ? (
        <Banner tone="warning">
          <div className="space-y-1 text-sm">
            <p className="font-bold">{t('continuity.pausedTitle')}</p>
            <p>{view.queue.pauseMessage || t('continuity.pausedBody')}</p>
            {view.queue.expectedResumeAt ? (
              <p className="font-semibold">
                {t('continuity.expectedResume')}: {view.queue.expectedResumeAt}
              </p>
            ) : null}
          </div>
        </Banner>
      ) : null}

      {/* FairCall arrival acknowledgement (only when turn is near or called) */}
      {(displayState === 'get_ready' || displayState === 'your_turn') ? (
        <Card className="space-y-3">
          {view.graceExpiresAt ? (
            <p className="text-sm text-text-muted">
              {lang === 'hi' ? 'आगमन की समय सीमा' : 'Arrival grace until'}{' '}
              {new Date(view.graceExpiresAt).toLocaleTimeString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
                timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
              })}
              . {lang === 'hi'
                ? 'देर होने पर ऑपरेटर से अपनी पर्ची के साथ मिलें।'
                : 'If you arrive later, show your token to the operator for recall.'}
            </p>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              variant={view.acknowledgedAt ? 'secondary' : 'primary'}
              fullWidth
              disabled={busyAck || Boolean(view.acknowledgedAt)}
              onClick={() => void handleAck()}
            >
              {view.acknowledgedAt ? t('faircall.onMyWayDone') : t('faircall.onMyWay')}
            </Button>
            <Button
              variant={view.arrivedAt ? 'secondary' : 'primary'}
              fullWidth
              disabled={busyAck || Boolean(view.arrivedAt)}
              onClick={() => void handleArrive()}
            >
              {view.arrivedAt ? t('faircall.reachedGateDone') : t('faircall.reachedGate')}
            </Button>
          </div>
          <p className="text-xs text-text-muted">{t('faircall.graceNote')}</p>
        </Card>
      ) : null}

      {/* WalkBack Intelligence panel */}
      {wb && wb.serviceWindowLabel && (displayState === 'waiting' || displayState === 'get_ready') ? (
        <Card className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold tracking-wide text-text-muted uppercase">
              {t('walkback.title')}
            </h2>
            <span className="text-xs font-medium text-text-muted">
              {wb.confidence === 'HIGH'
                ? t('walkback.confidenceHigh')
                : wb.confidence === 'MEDIUM'
                  ? t('walkback.confidenceMed')
                  : t('walkback.confidenceLow')}
            </span>
          </div>
          <div className="divide-y divide-border rounded-[var(--radius-md)] border border-border bg-surface-sunken text-sm">
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-text-muted">{t('walkback.window')}</span>
              <span className="font-bold tabular-nums text-text">{wb.serviceWindowLabel}</span>
            </div>
            {wb.recommendedDepartureLabel ? (
              <div className="flex items-center justify-between bg-accent-soft px-3 py-2">
                <span className="font-semibold text-accent-soft-ink">{t('walkback.departBy')}</span>
                <span className="font-extrabold tabular-nums text-accent-soft-ink">
                  {wb.recommendedDepartureLabel}
                </span>
              </div>
            ) : null}
            <div className="flex items-center justify-between px-3 py-2 text-xs text-text-muted">
              <span>
                {t('walkback.walkTime')}: {wb.walkingMinutes} min
              </span>
              <span>
                {t('walkback.buffer')}: {wb.safetyBufferMinutes} min
              </span>
            </div>
          </div>
          <p className="text-xs text-text-muted">{t('walkback.notGuaranteed')}</p>
        </Card>
      ) : null}

      {/* SafeWait Network locations */}
      {waitSpots.length > 0 && (displayState === 'waiting' || displayState === 'get_ready' || displayState === 'paused') ? (
        <section className="space-y-2" aria-label={t('safewait.title')}>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-bold tracking-wide text-text-muted uppercase">
              {t('safewait.title')}
            </h2>
            <span className="text-[11px] text-text-muted">{t('safewait.disclaimer')}</span>
          </div>
          <div className="grid gap-2.5">
            {waitSpots.map((spot) => {
              const isSelected = view.selectedSpotId === spot.spotId;
              return (
                <Card
                  key={spot.spotId}
                  padded={false}
                  className="space-y-2 p-4"
                  style={isSelected ? { borderColor: 'var(--color-accent)', borderWidth: '2px' } : undefined}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-base font-bold text-text">{spot.name}</p>
                      <p className="text-xs font-medium text-text-muted">
                        {statusLabel(spot.effectiveStatus)} · {spot.walkingMinutes} {t('cold.walkMin')} ·{' '}
                        {sourceLabel(spot.verificationSource)}
                      </p>
                    </div>
                    {typeof spot.availableSlots === 'number' ? (
                      <span className="shrink-0 rounded-[var(--radius-pill)] bg-surface-sunken px-2 py-0.5 text-xs font-semibold tabular-nums text-text">
                        {spot.availableSlots} {t('safewait.slots')}
                      </span>
                    ) : null}
                  </div>
                  {spot.amenities.length > 0 ? (
                    <p className="text-xs text-text-muted">{spot.amenities.join(' · ')}</p>
                  ) : null}
                  {spot.notes ? <p className="text-xs text-text-muted">{spot.notes}</p> : null}
                  <Button
                    variant={isSelected ? 'secondary' : 'primary'}
                    fullWidth
                    disabled={busySpotId === spot.spotId || spot.effectiveStatus === 'CLOSED'}
                    onClick={() => void handleSelectSpot(spot)}
                  >
                    {isSelected ? t('safewait.selected') : t('safewait.select')}
                  </Button>
                </Card>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Family Safety Net (backup contacts) */}
      {(displayState === 'waiting' || displayState === 'get_ready' || displayState === 'paused') ? (
        <Card className="space-y-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-text">{t('family.title')}</h2>
            <p className="text-xs text-text-muted">{t('family.subtitle')}</p>
          </div>
          {backupContacts.length > 0 ? (
            <div className="divide-y divide-border rounded-[var(--radius-md)] border border-border">
              {backupContacts.map((c) => (
                <div key={c.contactId} className="flex items-center justify-between px-3 py-2 text-sm">
                  <span className="font-medium text-text">
                    {c.label ? `${c.label} · ` : ''}••••{c.last4}
                  </span>
                  <button
                    type="button"
                    className="text-xs font-semibold text-status-missed-ink underline"
                    onClick={() => void handleRevokeBackup(c.contactId)}
                  >
                    {t('family.revoke')}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {backupContacts.length < 2 ? (
            bcOpen ? (
              <div className="space-y-2.5">
                <Field
                  id="bc-label"
                  label={t('family.labelPlaceholder')}
                  value={bcLabel}
                  onChange={(e) => setBcLabel(e.target.value)}
                />
                <Field
                  id="bc-phone"
                  label={t('kit.field.phoneLabel')}
                  type="tel"
                  inputMode="numeric"
                  placeholder={t('kit.field.phonePlaceholder')}
                  value={bcPhone}
                  onChange={(e) => setBcPhone(e.target.value)}
                />
                <label className="flex items-start gap-2 text-xs text-text-muted">
                  <input
                    type="checkbox"
                    checked={bcConsent}
                    onChange={(e) => setBcConsent(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>{t('family.consent')}</span>
                </label>
                {bcError ? <p className="text-xs font-semibold text-status-missed-ink">{bcError}</p> : null}
                <div className="flex gap-2">
                  <Button variant="secondary" fullWidth onClick={() => setBcOpen(false)}>
                    {t('common.cancel')}
                  </Button>
                  <Button variant="primary" fullWidth disabled={bcBusy} onClick={() => void handleAddBackup()}>
                    {t('family.add')}
                  </Button>
                </div>
              </div>
            ) : (
              <Button variant="secondary" fullWidth onClick={() => setBcOpen(true)}>
                {t('family.add')}
              </Button>
            )
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
