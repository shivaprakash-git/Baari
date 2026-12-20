export interface BilingualLineProps {
  en: string;
  hi: string;
  as?: 'p' | 'span' | 'h1' | 'h2';
  className?: string;
  mutedClassName?: string;
}

/**
 * Bilingual-by-design copy helper (used on Join, Poster, and Operator sub-labels).
 * English is shown as main text with the Hindi line directly beneath it (smaller).
 */
export function BilingualLine({
  en,
  hi,
  as = 'p',
  className = '',
  mutedClassName = 'text-text-muted',
}: BilingualLineProps) {
  const Tag = as;
  return (
    <span className={['flex flex-col gap-0.5', className].filter(Boolean).join(' ')}>
      <Tag lang="en" className="leading-snug">
        {en}
      </Tag>
      <span lang="hi" className={['text-[0.82em] font-normal leading-relaxed', mutedClassName].join(' ')}>
        {hi}
      </span>
    </span>
  );
}
