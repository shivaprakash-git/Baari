import { formatColdNightBanner } from '@shared/logic/index';
import type { WarmPlace } from '@shared/types';
import { useT } from '../i18n/useT';
import { Banner } from './Banner';
import { Card } from './Card';
import { FlameIcon } from './icons';

export interface ColdNightSectionProps {
  coldNight: boolean;
  coldLowC: number | null;
  places: WarmPlace[];
  showPlaces?: boolean;
}

export function ColdNightSection({
  coldNight,
  coldLowC,
  places,
  showPlaces = true,
}: ColdNightSectionProps) {
  const { lang, t } = useT();

  if (!coldNight && (!showPlaces || places.length === 0)) return null;

  const bannerText =
    coldNight && coldLowC !== null
      ? lang === 'hi'
        ? `ठंडी रात: न्यूनतम तापमान ${coldLowC} °C। अंदर इंतज़ार करें। आपका नंबर सुरक्षित है।`
        : formatColdNightBanner(coldLowC)
      : null;

  return (
    <section className="space-y-3" aria-label={bannerText ?? t('cold.placesTitle')}>
      {bannerText ? (
        <Banner tone="warning">
          <div className="flex items-start gap-1.5 font-semibold">
            <FlameIcon width={16} height={16} className="mt-0.5 shrink-0" />
            <span>{bannerText}</span>
          </div>
        </Banner>
      ) : null}

      {showPlaces && places.length > 0 ? (
        <div className="space-y-2">
          <h2 className="text-sm font-bold tracking-wide text-text-muted uppercase">
            {t('cold.placesTitle')}
          </h2>
          <div className="grid gap-2.5">
            {places.map((place, idx) => (
              <Card key={`${place.name}-${idx}`} padded={false} className="space-y-1 p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-base font-bold text-text">{place.name}</p>
                  <span className="shrink-0 rounded-[var(--radius-pill)] bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent-soft-ink">
                    {place.walkingMinutes} {t('cold.walkMin')}
                  </span>
                </div>
                {place.note ? <p className="text-sm text-text-muted">{place.note}</p> : null}
              </Card>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
