import { useState } from 'react';
import {
  Banner,
  BigNumber,
  BilingualLine,
  Button,
  Card,
  Field,
  Screen,
  Skeleton,
  StatusPill,
  Toast,
} from '../components';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';

interface KitPageProps {
  theme: Theme;
  onToggleTheme: () => void;
}

export default function KitPage({ theme, onToggleTheme }: KitPageProps) {
  const { t } = useT();
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('98765');

  return (
    <Screen theme={theme} onToggleTheme={onToggleTheme} title={t('kit.title')}>
      <div className="space-y-1">
        <p className="text-sm font-medium text-text-muted">{t('kit.subtitle')}</p>
      </div>

      {/* Status pills */}
      <section className="space-y-3" aria-labelledby="kit-statuses">
        <h2 id="kit-statuses" className="text-base font-bold text-text">
          {t('kit.section.statuses')}
        </h2>
        <Card className="flex flex-wrap gap-2.5">
          <StatusPill status="waiting" />
          <StatusPill status="get_ready" />
          <StatusPill status="your_turn" />
          <StatusPill status="served" />
          <StatusPill status="paused" />
          <StatusPill status="missed" />
          <StatusPill status="closed" />
        </Card>
      </section>

      {/* BigNumber */}
      <section className="space-y-3" aria-labelledby="kit-bignumber">
        <h2 id="kit-bignumber" className="text-base font-bold text-text">
          {t('kit.section.bigNumber')}
        </h2>
        <Card className="py-8">
          <BigNumber
            value={47}
            label={t('kit.bigNumber.label')}
            hint={t('kit.bigNumber.hint')}
          />
        </Card>
      </section>

      {/* Buttons */}
      <section className="space-y-3" aria-labelledby="kit-buttons">
        <h2 id="kit-buttons" className="text-base font-bold text-text">
          {t('kit.section.buttons')}
        </h2>
        <Card className="flex flex-col gap-3">
          <Button variant="primary" fullWidth>
            {t('kit.btn.primary')}
          </Button>
          <Button variant="secondary" fullWidth>
            {t('kit.btn.secondary')}
          </Button>
          <Button variant="danger" fullWidth>
            {t('kit.btn.danger')}
          </Button>
          <Button variant="primary" fullWidth loading>
            {t('kit.btn.loading')}
          </Button>
          <Button variant="secondary" fullWidth disabled>
            {t('kit.btn.disabled')}
          </Button>
        </Card>
      </section>

      {/* Card */}
      <section className="space-y-3" aria-labelledby="kit-card">
        <h2 id="kit-card" className="text-base font-bold text-text">
          {t('kit.section.card')}
        </h2>
        <Card className="space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-lg font-bold text-text">{t('kit.card.title')}</h3>
            <StatusPill status="get_ready" className="shrink-0" />
          </div>
          <p className="text-sm font-medium text-text-muted">{t('kit.card.meta')}</p>
          <p className="text-base text-text">{t('kit.card.body')}</p>
        </Card>
        <Card className="space-y-2">
          <BilingualLine
            en="Hold your place in line without standing in it."
            hi="लाइन में खड़े हुए बिना अपनी जगह पक्की करें।"
          />
        </Card>
      </section>

      {/* Banners */}
      <section className="space-y-3" aria-labelledby="kit-banners">
        <h2 id="kit-banners" className="text-base font-bold text-text">
          {t('kit.section.banners')}
        </h2>
        <div className="flex flex-col gap-3">
          <Banner tone="info">{t('kit.banner.info')}</Banner>
          <Banner tone="warning">{t('kit.banner.warning')}</Banner>
          <Banner tone="offline">{t('kit.banner.offline')}</Banner>
          <Banner
            tone="error"
            actionLabel={t('kit.banner.retry')}
            onAction={() => setToastMsg(t('kit.toast.message'))}
          >
            {t('kit.banner.error')}
          </Banner>
        </div>
      </section>

      {/* Fields */}
      <section className="space-y-3" aria-labelledby="kit-fields">
        <h2 id="kit-fields" className="text-base font-bold text-text">
          {t('kit.section.fields')}
        </h2>
        <Card className="flex flex-col gap-4">
          <Field
            label={t('kit.field.nameLabel')}
            placeholder={t('kit.field.namePlaceholder')}
            hint={t('kit.field.nameHint')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Field
            label={t('kit.field.phoneLabel')}
            type="tel"
            inputMode="numeric"
            placeholder={t('kit.field.phonePlaceholder')}
            error={t('kit.field.phoneError')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Card>
      </section>

      {/* Skeleton */}
      <section className="space-y-3" aria-labelledby="kit-skeleton">
        <h2 id="kit-skeleton" className="text-base font-bold text-text">
          {t('kit.section.skeleton')}
        </h2>
        <Card className="space-y-3">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-24 w-2/3 self-center mx-auto" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-14 w-full" />
        </Card>
      </section>

      {/* Toast */}
      <section className="space-y-3 pb-4" aria-labelledby="kit-toast">
        <h2 id="kit-toast" className="text-base font-bold text-text">
          {t('kit.section.toast')}
        </h2>
        <Button
          variant="secondary"
          fullWidth
          onClick={() => setToastMsg(t('kit.toast.message'))}
        >
          {t('kit.toast.trigger')}
        </Button>
      </section>

      <Toast message={toastMsg} onDismiss={() => setToastMsg(null)} />
    </Screen>
  );
}
