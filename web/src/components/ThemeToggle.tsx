import { useT } from '../i18n/useT';
import type { Theme } from '../theme/useTheme';
import { MoonIcon, SunIcon } from './icons';

export interface ThemeToggleProps {
  theme: Theme;
  onToggle: () => void;
  className?: string;
}

export function ThemeToggle({ theme, onToggle, className = '' }: ThemeToggleProps) {
  const { t } = useT();
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={isDark ? t('theme.toLight') : t('theme.toDark')}
      title={isDark ? t('theme.toLight') : t('theme.toDark')}
      className={[
        'inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-[var(--radius-pill)] border border-border bg-surface text-text hover:bg-surface-sunken',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {isDark ? <SunIcon width={20} height={20} /> : <MoonIcon width={20} height={20} />}
    </button>
  );
}
