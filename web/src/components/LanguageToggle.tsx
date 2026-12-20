import { useT } from '../i18n/useT';

/**
 * Unambiguous bilingual language selector showing both autonyms at all times:
 * "English | हिन्दी" — active option is highlighted in deep teal/ink.
 */
export function LanguageToggle({ className = '' }: { className?: string }) {
  const { lang, setLang, t } = useT();

  return (
    <div
      role="group"
      aria-label={t('lang.toggleLabel')}
      className={[
        'inline-flex shrink-0 items-center rounded-[var(--radius-pill)] border border-border bg-surface-sunken p-0.5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <button
        type="button"
        lang="en"
        aria-pressed={lang === 'en'}
        onClick={() => setLang('en')}
        className={[
          'inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-pill)] px-2.5 text-[13px] font-semibold leading-none whitespace-nowrap transition-colors',
          lang === 'en'
            ? 'bg-accent text-accent-ink shadow-xs'
            : 'bg-transparent text-text-muted hover:text-text',
        ].join(' ')}
      >
        English
      </button>
      <button
        type="button"
        lang="hi"
        aria-pressed={lang === 'hi'}
        onClick={() => setLang('hi')}
        className={[
          'inline-flex min-h-[44px] items-center justify-center rounded-[var(--radius-pill)] px-2.5 text-[13px] font-semibold leading-none whitespace-nowrap transition-colors',
          lang === 'hi'
            ? 'bg-accent text-accent-ink shadow-xs'
            : 'bg-transparent text-text-muted hover:text-text',
        ].join(' ')}
      >
        हिन्दी
      </button>
    </div>
  );
}
