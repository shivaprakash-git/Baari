import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import {
  ArrowLeftIcon,
  BrandMarkIcon,
  MoonIcon,
  MoreVerticalIcon,
  SunIcon,
} from './icons';
import { LanguageToggle } from './LanguageToggle';

export interface ScreenProps {
  theme: Theme;
  onToggleTheme: () => void;
  title?: string;
  headerTitle?: string;
  breadcrumb?: string;
  onBack?: () => void;
  backLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
  hideBrandMark?: boolean;
}

export function Screen({
  theme,
  onToggleTheme,
  title,
  headerTitle,
  breadcrumb,
  onBack,
  backLabel,
  children,
  footer,
  maxWidthClass = 'max-w-lg',
  hideBrandMark = false,
}: ScreenProps) {
  const { t } = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const isDark = theme === 'dark';

  return (
    <div className="flex min-h-[100svh] flex-col bg-bg text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[var(--radius-sm)] focus:bg-accent focus:px-4 focus:py-3 focus:font-semibold focus:text-accent-ink"
      >
        {t('app.skipToMain')}
      </a>

      <header className="no-print sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur-sm">
        <div
          className={[
            'mx-auto flex w-full items-center justify-between gap-2 px-2 py-1.5 sm:px-4',
            maxWidthClass,
          ].join(' ')}
        >
          <div className="flex min-w-0 items-center gap-1">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                aria-label={backLabel ?? t('common.back')}
                className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-text hover:bg-surface-sunken"
              >
                <ArrowLeftIcon width={20} height={20} />
              </button>
            ) : !hideBrandMark ? (
              <a
                href="/"
                className="inline-flex min-h-[48px] shrink-0 items-center gap-2 rounded-[var(--radius-sm)] pl-2 pr-1 text-text no-underline"
              >
                <BrandMarkIcon width={28} height={28} />
                <span className="text-[17px] font-bold tracking-tight whitespace-nowrap">
                  {t('app.name')}
                </span>
              </a>
            ) : null}

            {onBack ? (
              <div className="min-w-0 pr-1">
                {breadcrumb ? (
                  <p className="hidden truncate text-[11px] font-medium text-text-muted sm:block">
                    {breadcrumb}
                  </p>
                ) : null}
                <p className="truncate text-[15px] font-bold leading-tight text-text">
                  {headerTitle ?? title ?? t('app.name')}
                </p>
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <LanguageToggle />
            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-label={t('common.menu')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((o) => !o)}
                className="inline-flex h-12 w-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-text hover:bg-surface-sunken"
              >
                <MoreVerticalIcon width={20} height={20} />
              </button>
              {menuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-48 rounded-[var(--radius-md)] border border-border bg-surface p-1.5"
                  style={{ boxShadow: 'var(--shadow-raised)' }}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleTheme();
                      setMenuOpen(false);
                    }}
                    className="flex min-h-[48px] w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-left text-sm font-semibold text-text hover:bg-surface-sunken"
                  >
                    {isDark ? <SunIcon width={18} height={18} /> : <MoonIcon width={18} height={18} />}
                    <span>{isDark ? t('theme.toLight') : t('theme.toDark')}</span>
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className={['mx-auto flex w-full flex-1 flex-col gap-5 px-4 py-6', maxWidthClass].join(' ')}
      >
        {title ? (
          <h1 className="text-[26px] font-extrabold tracking-tight text-text leading-tight">
            {title}
          </h1>
        ) : null}
        {children}
      </main>

      {footer ? (
        <footer className="no-print sticky bottom-0 z-20 border-t border-border bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
          <div className={['mx-auto w-full', maxWidthClass].join(' ')}>{footer}</div>
        </footer>
      ) : null}
    </div>
  );
}
