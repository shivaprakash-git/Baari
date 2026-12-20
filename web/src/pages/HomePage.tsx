import { Button, Card, Screen } from '../components';
import {
  BellIcon,
  CheckCircleIcon,
  ClockIcon,
  FlameIcon,
  QrIcon,
  ShieldIcon,
} from '../components/icons';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';

interface HomePageProps {
  theme: Theme;
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
}

export default function HomePage({ theme, onToggleTheme, onNavigate }: HomePageProps) {
  const { lang, t } = useT();
  const hi = lang === 'hi';

  const pillars = [
    {
      path: '/pulse',
      tag: 'Baari 3.0',
      title: hi ? 'बारी पल्स (Baari Pulse)' : 'Baari Pulse',
      body: hi
        ? 'अस्पताल पहुँचने से पहले ताज़ा स्थिति जानें — आधिकारिक व सामुदायिक रिपोर्ट अलग-अलग दिखती हैं।'
        : "Know what's happening at your hospital before you travel. Official and community reports stay clearly separated.",
      cta: hi ? 'पल्स देखें' : 'Open Pulse',
    },
    {
      path: '/ready',
      tag: 'Baari 3.0',
      title: hi ? 'बारी रेडी (Baari Ready)' : 'Baari Ready',
      body: hi
        ? 'घर से निकलने से पहले विभाग और विज़िट के अनुसार चेकलिस्ट व रजिस्ट्रेशन निर्देश देखें।'
        : 'Prepare before leaving home with department-specific checklists, OPD schedules, and registration guides.',
      cta: hi ? 'चेकलिस्ट खोलें' : 'Open Ready',
    },
    {
      path: '/pass',
      tag: 'Offline',
      title: hi ? 'ऑफ़लाइन पॉकेट पास' : 'Offline Pocket Pass',
      body: hi
        ? 'कम इंटरनेट या ऑफ़लाइन होने पर भी ज़रूरी टोकन, चेकलिस्ट और पासपोर्ट जानकारी देखें (48 घंटे में स्वतः साफ़)।'
        : 'Your essential token, checklist, and visit stage saved locally on your phone even without internet (auto-expires in 48h).',
      cta: hi ? 'पॉकेट पास खोलें' : 'Open Pocket Pass',
    },
    {
      path: '/passport',
      tag: 'Workflow',
      title: hi ? 'विज़िट पासपोर्ट' : 'Visit Passport',
      body: hi
        ? 'रजिस्ट्रेशन से डॉक्टर, लैब और फ़ार्मेसी तक अपनी अस्पताल यात्रा का हर चरण ट्रैक करें।'
        : 'Manage every stage of your hospital visit — from registration and consultation to lab and pharmacy.',
      cta: hi ? 'पासपोर्ट शुरू करें' : 'Open Passport',
    },
  ];

  const atHospital = [
    {
      icon: <QrIcon width={20} height={20} />,
      title: hi ? 'एक QR स्कैन में लाइन से जुड़ें' : 'Join with one QR scan',
      body: hi
        ? 'कोई ऐप या लॉगिन नहीं। बिना फोन वालों के लिए ऑपरेटर कागज़ की पर्ची जारी कर सकते हैं। पब्लिक बोर्ड व शेयर लिंक शामिल।'
        : 'No app or login. Paper slips for families without phones, plus live token tracking, operator console, public board & shareable links.',
    },
    {
      icon: <FlameIcon width={20} height={20} />,
      title: hi ? 'सेफ़वेट और गर्म जगहें' : 'Find a SafeWait location',
      body: hi
        ? 'पैदल दूरी, सुविधाएं, उपलब्ध जगहें और अंतिम अपडेट का समय देखें। ठंडी रात (≤8 °C) पर स्वतः अलर्ट मिलता है।'
        : 'Live waiting-spot status, amenities, source verification, and automatic cold-night (≤8 °C) advisories.',
    },
    {
      icon: <ClockIcon width={20} height={20} />,
      title: hi ? 'वॉकबैक और फ़ेयरकॉल' : 'WalkBack & FairCall grace',
      body: hi
        ? 'अपनी दूरी के अनुसार निकलने का सुरक्षित समय पाएं। बुलाए जाने पर "मैं रास्ते में हूँ" व "गेट पर पहुँच गया" दबाएं।'
        : 'Location-aware departure windows, pause explanations with shift handover, and arrival acknowledgements with FIFO recall.',
    },
    {
      icon: <BellIcon width={20} height={20} />,
      title: hi ? 'परिवार सुरक्षा नेटवर्क' : 'Keep your family connected',
      body: hi
        ? '10 या कम लोग आगे रहने पर अलर्ट पाएं। सहमति से 2 बैकअप पारिवारिक नंबर जोड़ें और कभी भी हटाएं।'
        : 'Turn-near in-app & SMS alerts (when enabled), plus up to 2 consented backup family contacts with 48-hour privacy.',
    },
  ];

  return (
    <Screen theme={theme} onToggleTheme={onToggleTheme} maxWidthClass="max-w-5xl">
      {/* Hero */}
      <section className="grid items-center gap-8 pt-2 pb-4 lg:grid-cols-12 lg:gap-12 lg:pt-6">
        <div className="space-y-5 lg:col-span-7">
          <span className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] border border-border bg-accent-soft px-3.5 py-1.5 text-xs font-semibold tracking-wide text-accent-soft-ink">
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--color-warm)' }}
            />
            {hi ? 'बारी · संपूर्ण अस्पताल यात्रा प्लेटफ़ॉर्म' : 'Baari · Hospital Visit Platform'}
          </span>

          <h1 className="text-[34px] font-extrabold tracking-tight text-text leading-[1.12] sm:text-5xl">
            {hi ? 'आपकी अस्पताल यात्रा, शुरुआत से अंत तक।' : 'Your hospital visit, from start to finish.'}
          </h1>

          <p className="max-w-xl text-base text-text-muted sm:text-lg leading-relaxed">
            {hi
              ? 'जाने से पहले स्थिति जानें। तैयारी के साथ निकलें। गर्म जगह आराम करें। अपनी बारी कभी न खोएं।'
              : 'Know before you go. Prepare for your visit. Rest while you wait. Never lose your place.'}
          </p>

          <div className="flex flex-wrap gap-3 pt-1">
            <Button variant="primary" onClick={() => onNavigate('/new')}>
              {t('home.startQueue')}
            </Button>
            <Button variant="secondary" onClick={() => onNavigate('/pulse')}>
              {hi ? 'अस्पताल पल्स देखें' : 'Check hospital Pulse'}
            </Button>
            <Button variant="secondary" onClick={() => onNavigate('/ready')}>
              {hi ? 'तैयारी चेकलिस्ट' : 'Visit checklist'}
            </Button>
          </div>
        </div>

        {/* Token preview card */}
        <div className="mx-auto w-full max-w-[300px] lg:col-span-5" aria-hidden="true">
          <div
            className="rounded-[32px] border-[6px] border-[#0F172A] bg-bg p-3"
            style={{ boxShadow: 'var(--shadow-raised)' }}
          >
            <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-border-strong" />
            <div className="space-y-3 rounded-[20px] border border-border bg-surface p-4 text-center">
              <div className="flex items-center justify-between text-[11px] font-semibold text-text-muted">
                <span>District Hospital</span>
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: 'var(--status-waiting-bg)',
                    borderColor: 'var(--status-waiting-border)',
                    color: 'var(--status-waiting-ink)',
                  }}
                >
                  {t('status.waiting')}
                </span>
              </div>

              <div className="relative mx-auto flex h-36 w-36 items-center justify-center">
                <svg width="144" height="144" viewBox="0 0 144 144" className="-rotate-90">
                  <circle
                    cx="72"
                    cy="72"
                    r="60"
                    fill="none"
                    stroke="var(--color-surface-sunken)"
                    strokeWidth="10"
                  />
                  <circle
                    cx="72"
                    cy="72"
                    r="60"
                    fill="none"
                    stroke="var(--color-accent)"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={377}
                    strokeDashoffset={110}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] font-semibold tracking-wider text-text-muted uppercase">
                    {t('home.yourTokenSample')}
                  </span>
                  <span className="text-5xl font-extrabold tabular-nums text-text leading-none">
                    47
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="rounded-[10px] bg-surface-sunken px-2 py-1.5">
                  <p className="text-[10px] font-semibold text-text-muted uppercase">
                    {t('home.nowServingSample')}
                  </p>
                  <p className="text-lg font-extrabold tabular-nums text-text">35</p>
                </div>
                <div className="rounded-[10px] bg-accent-soft px-2 py-1.5">
                  <p className="text-[10px] font-semibold text-accent-soft-ink uppercase">
                    {hi ? 'वॉकबैक समय' : 'WalkBack'}
                  </p>
                  <p className="text-sm font-extrabold tabular-nums text-accent-soft-ink leading-7">
                    7:25 am
                  </p>
                </div>
              </div>

              <p
                className="rounded-[10px] border px-2.5 py-1.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--status-get-ready-bg)',
                  borderColor: 'var(--status-get-ready-border)',
                  color: 'var(--status-get-ready-ink)',
                }}
              >
                {hi ? 'सेफ़वेट · 8 मि पैदल · 7:25 पर निकलें' : 'SafeWait · 8 min walk · Leave by 7:25 am'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Baari 3.0 Core Pillars */}
      <section className="space-y-4 pt-2" aria-labelledby="pillars-title">
        <div className="space-y-1">
          <h2 id="pillars-title" className="text-xl font-extrabold tracking-tight text-text">
            {hi ? 'जाने से पहले और यात्रा के दौरान' : 'Before you travel & throughout your visit'}
          </h2>
          <p className="text-sm text-text-muted">
            {hi
              ? 'हर टूल सीधे बिना लॉगिन और बिना ऐप इंस्टॉल किए खुलता है।'
              : 'Every capability opens directly in your browser — no app install or account needed.'}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((p) => (
            <Card key={p.path} className="flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <span className="inline-block rounded-[var(--radius-pill)] bg-surface-sunken px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-text-muted uppercase">
                  {p.tag}
                </span>
                <h3 className="text-base font-bold text-text">{p.title}</h3>
                <p className="text-sm text-text-muted leading-relaxed">{p.body}</p>
              </div>
              <Button variant="secondary" fullWidth onClick={() => onNavigate(p.path)}>
                {p.cta}
              </Button>
            </Card>
          ))}
        </div>
      </section>

      {/* At the Hospital (Baari 1.0 + 2.0) */}
      <section className="space-y-4 pt-2" aria-labelledby="hospital-title">
        <h2 id="hospital-title" className="text-xl font-extrabold tracking-tight text-text">
          {hi ? 'और जब आप अस्पताल पहुँचते हैं' : 'And when you reach the hospital'}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {atHospital.map((item) => (
            <Card key={item.title} className="space-y-2.5">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-accent-soft text-accent-soft-ink">
                {item.icon}
              </span>
              <h3 className="text-base font-bold text-text">{item.title}</h3>
              <p className="text-sm text-text-muted leading-relaxed">{item.body}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Trust & AIIMS precedent */}
      <Card className="space-y-3 border-border-strong">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-accent-soft text-accent-soft-ink">
            <ShieldIcon width={20} height={20} />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-text">{t('home.trustTitle')}</h2>
            <p className="text-sm text-text-muted leading-relaxed">{t('home.trustBody')}</p>
          </div>
        </div>
        <div className="grid gap-2 border-t border-border pt-3 text-xs text-text-muted sm:grid-cols-2">
          <p className="flex items-start gap-2">
            <CheckCircleIcon width={16} height={16} className="mt-0.5 shrink-0 text-accent" />
            <span>{t('home.trustPrivacy')}</span>
          </p>
          <p className="flex items-start gap-2">
            <CheckCircleIcon width={16} height={16} className="mt-0.5 shrink-0 text-accent" />
            <span>{t('home.trustChannels')}</span>
          </p>
        </div>
      </Card>

      <footer className="pb-4 text-center text-xs text-text-muted">{t('home.footerNote')}</footer>
    </Screen>
  );
}
