export interface BigNumberProps {
  value: number | string;
  label?: string;
  hint?: string;
  className?: string;
}

export function BigNumber({ value, label, hint, className = '' }: BigNumberProps) {
  return (
    <div className={['flex flex-col items-center text-center', className].filter(Boolean).join(' ')}>
      {label ? (
        <span className="mb-1 text-sm font-medium tracking-wide text-text-muted uppercase">
          {label}
        </span>
      ) : null}
      <div className="baari-big-number text-text" aria-label={label ? `${label}: ${value}` : String(value)}>
        {value}
      </div>
      {hint ? <p className="mt-2 text-base font-medium text-text-muted">{hint}</p> : null}
    </div>
  );
}
