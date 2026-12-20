import { useState, type FormEvent } from 'react';
import { normalizeIndianPhone } from '@shared/logic/index';
import type { CreateQueueResponse, WarmPlace } from '@shared/types';
import { getApiClient } from '../api/client';
import { Banner, Button, Card, Field, Screen } from '../components';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { setOperatorJoinKey, setOperatorSession } from '../utils/storage';

interface NewQueuePageProps {
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onBack: () => void;
}

export default function NewQueuePage({ theme, onToggleTheme, onNavigate, onBack }: NewQueuePageProps) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [serviceStart, setServiceStart] = useState('07:00');
  const [pin, setPin] = useState('');
  const [showOptional, setShowOptional] = useState(false);
  const [operatorPhone, setOperatorPhone] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const [places, setPlaces] = useState<WarmPlace[]>([]);
  const [errors, setErrors] = useState<{ name?: string; pin?: string; phone?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreateQueueResponse | null>(null);

  const requestLocation = () => {
    if (!navigator.geolocation) {
      setLocMsg(t('new.locationDenied'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setLocMsg(t('new.locationSaved'));
      },
      () => setLocMsg(t('new.locationDenied')),
      { timeout: 6000 }
    );
  };

  const addPlace = () => {
    if (places.length >= 5) return;
    setPlaces((prev) => [...prev, { name: '', walkingMinutes: 3, note: '' }]);
  };

  const updatePlace = (idx: number, patch: Partial<WarmPlace>) => {
    setPlaces((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const removePlace = (idx: number) => {
    setPlaces((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const nextErr: { name?: string; pin?: string; phone?: string } = {};
    if (name.trim().length < 2) nextErr.name = t('new.errPlace');
    if (!/^\d{4}$/.test(pin.trim())) nextErr.pin = t('new.errPin');
    if (operatorPhone.trim().length > 0 && !normalizeIndianPhone(operatorPhone)) {
      nextErr.phone = t('new.errPhone');
    }
    setErrors(nextErr);
    if (Object.keys(nextErr).length > 0) return;

    setBusy(true);
    setSubmitError(null);
    try {
      const api = await getApiClient();
      const validPlaces = places
        .filter((p) => p.name.trim().length > 0)
        .map((p) => ({
          name: p.name.trim(),
          walkingMinutes: Math.max(1, Math.round(Number(p.walkingMinutes) || 1)),
          note: p.note?.trim() || undefined,
        }));

      const res = await api.createQueue({
        name: name.trim(),
        serviceStart,
        pin: pin.trim(),
        operatorPhone: operatorPhone.trim() || undefined,
        lat: coords?.lat,
        lon: coords?.lon,
        places: validPlaces,
      });
      setOperatorSession(res.queueId, res.operatorToken);
      setOperatorJoinKey(res.queueId, res.joinKey);
      setCreated(res);
    } catch {
      setSubmitError(t('join.errNetworkBody'));
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    return (
      <Screen
        theme={theme}
        onToggleTheme={onToggleTheme}
        headerTitle={t('new.doneTitle')}
        title={t('new.doneTitle')}
        onBack={() => onNavigate('/')}
        maxWidthClass="max-w-xl"
      >
        <p className="text-base text-text-muted">{t('new.doneBody')}</p>
        <Card className="space-y-1">
          <p className="text-lg font-bold text-text">{created.queue.name}</p>
          <p className="text-xs font-semibold text-text-muted tabular-nums">
            Queue ID: {created.queueId}
          </p>
        </Card>
        <div className="flex flex-col gap-3">
          <Button
            variant="primary"
            fullWidth
            onClick={() => onNavigate(`/q/${created.queueId}`)}
          >
            {t('new.openHub')}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            onClick={() => onNavigate(`/q/${created.queueId}/poster`)}
          >
            {t('new.openPoster')}
          </Button>
          <Button
            variant="secondary"
            fullWidth
            onClick={() => onNavigate(`/q/${created.queueId}/operator`)}
          >
            {t('new.openOperator')}
          </Button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen
      theme={theme}
      onToggleTheme={onToggleTheme}
      headerTitle={t('new.title')}
      breadcrumb={t('app.name')}
      title={t('new.title')}
      onBack={onBack}
      maxWidthClass="max-w-xl"
    >
      <p className="text-base text-text-muted">{t('new.subtitle')}</p>
      {submitError ? <Banner tone="error">{submitError}</Banner> : null}
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <Card className="flex flex-col gap-4">
          <Field
            label={t('new.placeLabel')}
            placeholder={t('new.placePlaceholder')}
            value={name}
            error={errors.name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
            onChange={(e) => setName((e.target as HTMLInputElement).value)}
            required
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('new.startTimeLabel')}
              type="time"
              value={serviceStart}
              onInput={(e) => setServiceStart((e.target as HTMLInputElement).value)}
              onChange={(e) => setServiceStart((e.target as HTMLInputElement).value)}
              required
            />
            <Field
              label={t('new.pinLabel')}
              placeholder={t('new.pinPlaceholder')}
              hint={t('new.pinHint')}
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              error={errors.pin}
              onInput={(e) =>
                setPin((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))
              }
              onChange={(e) =>
                setPin((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 4))
              }
              required
            />
          </div>
        </Card>

        <Card className="space-y-3">
          <button
            type="button"
            aria-expanded={showOptional}
            onClick={() => setShowOptional((v) => !v)}
            className="flex min-h-[48px] w-full items-center justify-between text-left text-sm font-semibold text-accent"
          >
            <span>{t('new.optionalHeading')}</span>
            <span aria-hidden="true">{showOptional ? '−' : '+'}</span>
          </button>

          {showOptional ? (
            <div className="space-y-4 pt-1">
              <Field
                label={t('new.opPhoneLabel')}
                placeholder={t('new.opPhonePlaceholder')}
                hint={t('new.opPhoneHint')}
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={operatorPhone}
                error={errors.phone}
                onInput={(e) =>
                  setOperatorPhone(
                    (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10)
                  )
                }
                onChange={(e) =>
                  setOperatorPhone(
                    (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 10)
                  )
                }
              />

              <div className="space-y-2">
                <Button variant="secondary" fullWidth onClick={requestLocation}>
                  {t('new.useLocation')}
                </Button>
                {locMsg ? <p className="text-xs text-text-muted">{locMsg}</p> : null}
              </div>

              <div className="space-y-2.5 border-t border-border pt-3">
                <p className="text-sm font-semibold text-text">{t('new.warmPlacesLabel')}</p>
                {places.map((p, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-[var(--radius-md)] border border-border bg-surface-sunken p-3"
                  >
                    <Field
                      label={t('new.warmPlaceName')}
                      value={p.name}
                      onInput={(e) =>
                        updatePlace(idx, { name: (e.target as HTMLInputElement).value })
                      }
                      onChange={(e) =>
                        updatePlace(idx, { name: (e.target as HTMLInputElement).value })
                      }
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <Field
                        label={t('new.warmPlaceMins')}
                        type="number"
                        inputMode="numeric"
                        value={String(p.walkingMinutes)}
                        onInput={(e) =>
                          updatePlace(idx, {
                            walkingMinutes: Number((e.target as HTMLInputElement).value) || 1,
                          })
                        }
                        onChange={(e) =>
                          updatePlace(idx, {
                            walkingMinutes: Number((e.target as HTMLInputElement).value) || 1,
                          })
                        }
                      />
                      <Field
                        label={t('new.warmPlaceNote')}
                        value={p.note ?? ''}
                        onInput={(e) =>
                          updatePlace(idx, { note: (e.target as HTMLInputElement).value })
                        }
                        onChange={(e) =>
                          updatePlace(idx, { note: (e.target as HTMLInputElement).value })
                        }
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => removePlace(idx)}
                      className="min-h-[48px] text-sm font-semibold text-[var(--status-missed-ink)] underline"
                    >
                      {t('new.removeWarmPlace')}
                    </button>
                  </div>
                ))}
                {places.length < 5 ? (
                  <Button variant="secondary" fullWidth onClick={addPlace}>
                    {t('new.addWarmPlace')}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>

        <Button type="submit" variant="primary" fullWidth loading={busy}>
          {t('new.submit')}
        </Button>
      </form>
    </Screen>
  );
}
